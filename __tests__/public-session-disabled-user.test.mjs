import { jest } from '@jest/globals'
import { createHash } from 'node:crypto'
import { FakeDb } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger }))

const { createPublicSession, getPublicSessionFromRequest, revokeAllUserSessions } = await import('../lib/publicSessions.mjs')
const { AccountDisabledError } = await import('../lib/userStatus.mjs')

const future = () => new Date(Date.now() + 86_400_000).toISOString()

beforeEach(() => {
  fakeDb.collections.clear()
  logger.warn.mockClear()
})

function seedUser(fields) {
  return fakeDb.collection('publicUsers').insertOne({ id: 'u1', email: 'u1@example.com', name: 'U One', ...fields })
}

function seedSession(token, userId = 'u1') {
  return fakeDb.collection('publicSessions').insertOne({
    tokenHash: createHash('sha256').update(token).digest('hex'),
    userId,
    createdAt: new Date().toISOString(),
    expiresAt: future(),
  })
}

const req = (token) => ({ headers: { cookie: `public-session=${token}` } })

describe('choke points 1 and 2 for disabled users', () => {
  test('createPublicSession throws AccountDisabledError', async () => {
    await seedUser({ status: 'disabled' })
    await expect(createPublicSession('u1', {})).rejects.toBeInstanceOf(AccountDisabledError)
    expect(fakeDb.collection('publicSessions').docs).toHaveLength(0)
    expect(logger.warn).toHaveBeenCalledWith('session refused', { event: 'sso_session_refused_disabled', userId: 'u1' })
  })

  test('createPublicSession works for a user without status', async () => {
    await seedUser({})
    const token = await createPublicSession('u1', {})
    expect(token).toMatch(/^[a-f0-9]{64}$/)
  })

  test('getPublicSessionFromRequest returns null for a disabled user', async () => {
    await seedUser({ status: 'disabled' })
    await seedSession('t'.repeat(64))
    expect(await getPublicSessionFromRequest(req('t'.repeat(64)))).toBeNull()
  })

  test('getPublicSessionFromRequest returns the active user', async () => {
    await seedUser({ status: 'active' })
    await seedSession('a'.repeat(64))
    const ctx = await getPublicSessionFromRequest(req('a'.repeat(64)))
    expect(ctx.user.id).toBe('u1')
  })

  test('revokeAllUserSessions ends live sessions with a field-scoped update', async () => {
    await seedSession('a'.repeat(64))
    await seedSession('b'.repeat(64))
    await seedSession('c'.repeat(64), 'other')
    const n = await revokeAllUserSessions('u1', 'account_disabled')
    expect(n).toBe(2)
    const sessions = fakeDb.collection('publicSessions')
    expect(sessions.docs).toHaveLength(3)
    const mine = sessions.docs.filter((d) => d.userId === 'u1')
    expect(mine.every((d) => d.revokeReason === 'account_disabled' && d.expiresAt <= new Date().toISOString())).toBe(true)
    expect(sessions.calls.some((c) => c.op === 'deleteMany')).toBe(false)
  })
})
