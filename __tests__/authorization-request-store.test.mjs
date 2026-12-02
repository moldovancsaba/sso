import { jest } from '@jest/globals'
import { FakeDb } from './helpers/fakeDb.mjs'

let fakeDb
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))

const store = await import('../lib/oauth/authorizationRequests.mjs')
const {
  createAuthorizationRequest,
  getAuthorizationRequestForUser,
  consumeAuthorizationRequest,
  isValidRequestId,
  AUTHORIZATION_REQUESTS_COLLECTION,
} = store

const T0 = new Date('2026-12-02T10:00:00Z')
const base = {
  user_id: 'user-a',
  client_id: 'client-1',
  redirect_uri: 'https://app.example.test/callback',
  scope: 'openid profile',
  state: 'st-1',
  nonce: 'n-1',
  code_challenge: 'challenge-1',
  code_challenge_method: 'S256',
}

const col = () => fakeDb.collection(AUTHORIZATION_REQUESTS_COLLECTION)

beforeEach(() => {
  fakeDb = new FakeDb()
})

describe('authorization request store', () => {
  test('create stores a user-bound 10-minute record with Date fields and an unguessable id', async () => {
    const { id, expires_at } = await createAuthorizationRequest({ ...base, now: T0 })
    expect(isValidRequestId(id)).toBe(true)
    expect(Buffer.from(id, 'base64url')).toHaveLength(32)
    expect(expires_at.getTime() - T0.getTime()).toBe(600_000)

    const [doc] = col().docs
    expect(doc).toEqual(expect.objectContaining({
      id, user_id: 'user-a', client_id: 'client-1', scope: 'openid profile', state: 'st-1', nonce: 'n-1',
      code_challenge: 'challenge-1', code_challenge_method: 'S256', consumed_at: null, decision: null,
    }))
    // A BSON Date, not a string (the fake store clones across realms, so check the tag).
    expect(Object.prototype.toString.call(doc.created_at)).toBe('[object Date]')
    expect(Object.prototype.toString.call(doc.expires_at)).toBe('[object Date]')
    expect(JSON.stringify(doc)).not.toMatch(/@/)

    const second = await createAuthorizationRequest({ ...base, now: T0 })
    expect(second.id).not.toBe(id)
  })

  test('creates the unique id index and the Date TTL index', async () => {
    await createAuthorizationRequest({ ...base, now: T0 })
    expect(col().indexes).toEqual(expect.arrayContaining([
      { spec: { id: 1 }, options: { unique: true } },
      { spec: { expires_at: 1 }, options: { expireAfterSeconds: 0 } },
    ]))
  })

  test('no challenge means no method, and an absent nonce is stored as null', async () => {
    await createAuthorizationRequest({ ...base, nonce: undefined, code_challenge: undefined, code_challenge_method: 'S256', now: T0 })
    expect(col().docs[0]).toEqual(expect.objectContaining({ nonce: null, code_challenge: null, code_challenge_method: null }))
  })

  test('refuses to store without the bound user or state', async () => {
    await expect(createAuthorizationRequest({ ...base, user_id: '' })).rejects.toThrow('user_id is required')
    await expect(createAuthorizationRequest({ ...base, state: undefined })).rejects.toThrow('state is required')
  })

  test('bound to its user: another user gets wrong_user, the owner gets the record', async () => {
    const { id } = await createAuthorizationRequest({ ...base, now: T0 })
    const later = new Date(T0.getTime() + 60_000)
    expect(await getAuthorizationRequestForUser(id, 'user-b', later)).toEqual({ status: 'wrong_user' })
    const own = await getAuthorizationRequestForUser(id, 'user-a', later)
    expect(own.status).toBe('ok')
    expect(own.request.client_id).toBe('client-1')
  })

  test('expires after 10 minutes even before the TTL monitor removes it', async () => {
    const { id } = await createAuthorizationRequest({ ...base, now: T0 })
    const after = new Date(T0.getTime() + 600_001)
    expect(await getAuthorizationRequestForUser(id, 'user-a', after)).toEqual({ status: 'expired' })
    expect(await consumeAuthorizationRequest(id, 'user-a', 'approve', after)).toEqual({ status: 'expired' })
    expect(col().docs[0].consumed_at).toBeNull()
  })

  test('single use: the first decision wins, the second gets used', async () => {
    const { id } = await createAuthorizationRequest({ ...base, now: T0 })
    const now = new Date(T0.getTime() + 1000)
    const first = await consumeAuthorizationRequest(id, 'user-a', 'approve', now)
    expect(first.status).toBe('ok')
    expect(first.request).toEqual(expect.objectContaining({ decision: 'approve', consumed_at: now }))
    expect(await consumeAuthorizationRequest(id, 'user-a', 'deny', now)).toEqual({ status: 'used' })
    expect(await getAuthorizationRequestForUser(id, 'user-a', now)).toEqual({ status: 'used' })
    expect(col().docs[0].decision).toBe('approve')
  })

  test('another user cannot consume it, and the miss leaves it usable for the owner', async () => {
    const { id } = await createAuthorizationRequest({ ...base, now: T0 })
    const now = new Date(T0.getTime() + 1000)
    expect(await consumeAuthorizationRequest(id, 'user-b', 'approve', now)).toEqual({ status: 'wrong_user' })
    expect((await consumeAuthorizationRequest(id, 'user-a', 'deny', now)).status).toBe('ok')
  })

  test('unknown or malformed ids are not_found without guessing', async () => {
    expect(await getAuthorizationRequestForUser('x'.repeat(43), 'user-a')).toEqual({ status: 'not_found' })
    expect(await getAuthorizationRequestForUser('../etc', 'user-a')).toEqual({ status: 'not_found' })
    expect(await consumeAuthorizationRequest({ $ne: null }, 'user-a', 'approve')).toEqual({ status: 'not_found' })
    await expect(consumeAuthorizationRequest('x'.repeat(43), 'user-a', 'maybe')).rejects.toThrow()
  })
})
