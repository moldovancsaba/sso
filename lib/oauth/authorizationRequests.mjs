/**
 * lib/oauth/authorizationRequests.mjs — server-stored OAuth authorization requests
 *
 * WHAT: When `/api/oauth/authorize` needs the user's consent, it stores the validated request
 *       here (bound to the signed-in user, 10 minutes, single use) and sends the browser to
 *       `/oauth/consent?request_id=<id>`. The consent page shows and decides that record only.
 * WHY: The consent screen used to be driven by an unsigned base64 blob in its URL, so a crafted
 *      link could show any app name, store consent for unvalidated input, and run script on
 *      Deny through a `javascript:` redirect_uri. The first-consent code also lost the OIDC
 *      `nonce` (security-embargo issue 3).
 *
 * Collection `authorizationRequests`:
 *   { id, user_id, client_id, redirect_uri, scope, state, nonce, code_challenge,
 *     code_challenge_method, created_at: Date, expires_at: Date, consumed_at: Date|null,
 *     decision: 'approve'|'deny'|null }
 * Indexes (created lazily, once per connection): `{id:1}` unique, `{expires_at:1}` TTL.
 * The record never holds an e-mail address.
 */
import { randomBytes } from 'crypto'
import { getDb } from '../db.mjs'

export const AUTHORIZATION_REQUESTS_COLLECTION = 'authorizationRequests'
export const AUTHORIZATION_REQUEST_TTL_SECONDS = 600
export const DECISIONS = ['approve', 'deny']

// 32 random bytes in base64url are 43 characters without padding.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/

const indexedDbs = new WeakSet()

export function isValidRequestId(id) {
  return typeof id === 'string' && REQUEST_ID_PATTERN.test(id)
}

export function generateRequestId() {
  return randomBytes(32).toString('base64url')
}

async function getCollection() {
  const db = await getDb()
  const col = db.collection(AUTHORIZATION_REQUESTS_COLLECTION)
  if (!indexedDbs.has(db)) {
    // WHAT: createIndex is idempotent; running it once per connection keeps the hot path to
    //       one write while still creating the indexes on a fresh database.
    await col.createIndex({ id: 1 }, { unique: true })
    await col.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 })
    indexedDbs.add(db)
  }
  return col
}

function optionalString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * createAuthorizationRequest
 * Stores an already-validated authorization request for one user.
 *
 * @returns {Promise<{id: string, expires_at: Date}>}
 */
export async function createAuthorizationRequest({
  user_id,
  client_id,
  redirect_uri,
  scope,
  state,
  nonce,
  code_challenge,
  code_challenge_method,
  now = new Date(),
  ttlSeconds = AUTHORIZATION_REQUEST_TTL_SECONDS,
}) {
  for (const [name, value] of Object.entries({ user_id, client_id, redirect_uri, scope, state })) {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`${name} is required`)
  }

  const challenge = optionalString(code_challenge)
  const record = {
    id: generateRequestId(),
    user_id,
    client_id,
    redirect_uri,
    scope,
    state,
    nonce: optionalString(nonce),
    code_challenge: challenge,
    // WHAT: The method is meaningful only next to a challenge; authorize defaults it to S256
    //       even when no challenge was sent.
    code_challenge_method: challenge ? (optionalString(code_challenge_method) || 'S256') : null,
    created_at: now,
    expires_at: new Date(now.getTime() + ttlSeconds * 1000),
    consumed_at: null,
    decision: null,
  }

  const col = await getCollection()
  await col.insertOne(record)
  return { id: record.id, expires_at: record.expires_at }
}

/**
 * classifyRecord
 * The one rule that turns a stored record into an outcome for a given user.
 * Order: unknown -> wrong user -> expired -> used, so another account learns nothing about
 * the state of a request that is not theirs.
 *
 * @returns {'ok'|'not_found'|'wrong_user'|'expired'|'used'}
 */
export function classifyRecord(record, userId, now = new Date()) {
  if (!record) return 'not_found'
  if (record.user_id !== userId) return 'wrong_user'
  // WHAT: Read as a time value, not with instanceof (a Date from another realm, e.g. a test
  //       double, fails instanceof). A missing or unreadable expiry counts as expired.
  const expiresAt = record.expires_at ? new Date(record.expires_at).getTime() : NaN
  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return 'expired'
  if (record.consumed_at) return 'used'
  return 'ok'
}

/**
 * getAuthorizationRequestForUser
 * @returns {Promise<{status: 'ok', request: Object} | {status: 'not_found'|'wrong_user'|'expired'|'used'}>}
 */
export async function getAuthorizationRequestForUser(id, userId, now = new Date()) {
  if (!isValidRequestId(id) || typeof userId !== 'string' || !userId) return { status: 'not_found' }
  const col = await getCollection()
  const record = await col.findOne({ id })
  const status = classifyRecord(record, userId, now)
  return status === 'ok' ? { status, request: record } : { status }
}

/**
 * consumeAuthorizationRequest
 * Atomically marks the request as decided. Exactly one caller wins; a second decision (double
 * click, second tab, retry after a lost response) gets `used`.
 *
 * @returns {Promise<{status: 'ok', request: Object} | {status: 'not_found'|'wrong_user'|'expired'|'used'}>}
 */
export async function consumeAuthorizationRequest(id, userId, decision, now = new Date()) {
  if (!DECISIONS.includes(decision)) throw new Error('decision must be approve or deny')
  if (!isValidRequestId(id) || typeof userId !== 'string' || !userId) return { status: 'not_found' }

  const col = await getCollection()
  const request = await col.findOneAndUpdate(
    { id, user_id: userId, consumed_at: null, expires_at: { $gt: now } },
    { $set: { consumed_at: now, decision } },
    { returnDocument: 'after' }
  )
  if (request) return { status: 'ok', request }

  // WHAT: Explain the miss with a follow-up read; it never changes anything.
  const record = await col.findOne({ id })
  const status = classifyRecord(record, userId, now)
  // A record that reads as `ok` here was consumed or changed between the two calls.
  return { status: status === 'ok' ? 'used' : status }
}

/** HTTP mapping shared by the GET and decision endpoints. */
export const STATUS_HTTP = {
  not_found: { code: 404, error: 'request_not_found' },
  expired: { code: 404, error: 'request_not_found' },
  wrong_user: { code: 403, error: 'wrong_user' },
  used: { code: 409, error: 'request_used' },
}
