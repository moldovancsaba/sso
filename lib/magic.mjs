/**
 * lib/magic.mjs — signed links that work once and for a limited time
 * WHAT: Creates, reads and uses up the links that are sent by e-mail: sign-in links for admins and
 *       users, the link that confirms an e-mail address and the link that connects a social account.
 * WHY: One place decides what a valid link is. Reading a link changes nothing, so a mail program
 *      that opens it does not use it up; only consume…() does, and only for one request.
 */
import crypto, { randomUUID } from 'crypto'
import { getDb } from './db.mjs'
import { timingSafeStringEqual } from './timingSafeCompare.mjs'

export const PUBLIC_LINK_TYPES = ['public-magic', 'email_verification', 'social_link']

const KINDS = {
  admin: {
    collection: 'adminMagicTokens',
    types: ['admin-magic'],
    secret: () => process.env.SSO_ADMIN_MAGIC_SECRET ?? process.env.ADMIN_MAGIC_SECRET,
  },
  public: {
    collection: 'publicMagicTokens',
    types: PUBLIC_LINK_TYPES,
    secret: () => (process.env.SSO_PUBLIC_MAGIC_SECRET ?? process.env.PUBLIC_MAGIC_SECRET)
      || (process.env.SSO_JWT_SECRET ?? process.env.JWT_SECRET),
  },
}

const sign = (payloadPart, secret) => crypto.createHmac('sha256', secret).update(payloadPart).digest('base64url')

function requireSecret(kind) {
  const secret = KINDS[kind].secret()
  if (!secret) throw new Error(`No signing secret is set for ${kind} links`)
  return secret
}

function encode(payload, secret) {
  const payloadPart = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${payloadPart}.${sign(payloadPart, secret)}`
}

// Admin links carry an ISO date, public links seconds.
const expiresAtMs = (exp) => (typeof exp === 'number' ? exp * 1000 : Date.parse(exp))

/**
 * Checks signature, type and age. Writes nothing and does not read the database.
 * @param {'admin'|'public'} kind
 * @returns {{ok: true, payload: object} | {ok: false, error: string}}
 */
export function readLinkToken(kind, token) {
  if (!token || typeof token !== 'string') return { ok: false, error: 'invalid_token' }
  const [payloadPart, signature, ...rest] = token.split('.')
  if (!payloadPart || !signature || rest.length) return { ok: false, error: 'invalid_token' }
  if (!timingSafeStringEqual(signature, sign(payloadPart, requireSecret(kind)))) return { ok: false, error: 'bad_signature' }

  let payload
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, error: 'bad_payload' }
  }
  if (!KINDS[kind].types.includes(payload?.typ)) return { ok: false, error: 'wrong_type' }
  if (!payload.jti || !payload.email) return { ok: false, error: 'bad_payload' }
  if (!(expiresAtMs(payload.exp) > Date.now())) return { ok: false, error: 'expired' }
  return { ok: true, payload }
}

/**
 * Checks a link and uses it up in one step, so that of two requests only one goes on.
 * @returns {Promise<{ok: true, payload: object, data: object|null} | {ok: false, error: string}>}
 */
async function consumeOnce(kind, token) {
  const read = readLinkToken(kind, token)
  if (!read.ok) return read
  const db = await getDb()
  const col = db.collection(KINDS[kind].collection)
  const { jti } = read.payload
  const record = await col.findOneAndUpdate({ jti, usedAt: null }, { $set: { usedAt: new Date().toISOString() } })
  if (record) return { ok: true, payload: read.payload, data: record.data ?? null }
  return { ok: false, error: (await col.findOne({ jti })) ? 'already_used' : 'unknown_token' }
}

export const consumeMagicToken = (token) => consumeOnce('admin', token)
export const consumePublicMagicToken = (token) => consumeOnce('public', token)

export async function createMagicToken(email, ttlSeconds = 900, redirectUri = null) {
  const secret = requireSecret('admin')
  const now = new Date()
  const exp = new Date(now.getTime() + ttlSeconds * 1000).toISOString()
  const payload = {
    typ: 'admin-magic',
    email: (email || '').toLowerCase().trim(),
    iat: now.toISOString(),
    exp,
    jti: randomUUID(),
    ...(redirectUri && { redirectUri }),
  }

  const db = await getDb()
  const col = db.collection('adminMagicTokens')
  try {
    await col.createIndex({ jti: 1 }, { unique: true })
  } catch {}
  await col.insertOne({ jti: payload.jti, email: payload.email, createdAt: payload.iat, exp, usedAt: null })

  return { token: encode(payload, secret), jti: payload.jti, expiresAt: exp }
}

/**
 * @param {object} options
 * @param {'public-magic'|'email_verification'|'social_link'} [options.typ]
 * @param {string} options.email - the address the link is sent to
 * @param {string|null} [options.redirectUri] - where the person goes on afterwards; checked when used
 * @param {object} [options.claims] - extra values the page may show; they are readable in the link
 * @param {object} [options.data] - values kept in the database only
 */
export async function createPublicMagicToken({ typ = 'public-magic', email, ttlSeconds = 900, redirectUri = null, claims = {}, data = null }) {
  const secret = requireSecret('public')
  const iat = Math.floor(Date.now() / 1000)
  const exp = iat + ttlSeconds
  const jti = randomUUID()

  const db = await getDb()
  const col = db.collection('publicMagicTokens')
  try {
    await col.createIndex({ exp: 1 }, { expireAfterSeconds: 0 })
    await col.createIndex({ jti: 1 }, { unique: true })
  } catch {}
  await col.insertOne({ jti, typ, email, createdAt: new Date(), exp: new Date(exp * 1000), usedAt: null, ...(data && { data }) })

  return {
    token: encode({ ...claims, typ, email, iat, exp, jti, ...(redirectUri && { redirectUri }) }, secret),
    expiresAt: new Date(exp * 1000),
  }
}
