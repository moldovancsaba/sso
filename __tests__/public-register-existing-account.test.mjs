import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ registerRateLimiter: jest.fn() }))
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger }))
const createPublicSession = jest.fn(async () => 'b'.repeat(64))
jest.unstable_mockModule('../lib/publicSessions.mjs', () => ({
  createPublicSession,
  getSessionRequestMetadata: () => ({ ip: '127.0.0.1', userAgent: 'jest' }),
  setPublicSessionCookie: (res, token) => res.setHeader('Set-Cookie', `public-session=${token}; Path=/`),
}))

const { default: handler } = await import('../pages/api/public/register.js')
const publicUsers = await import('../lib/publicUsers.mjs')

const ACCOUNT_EXISTS_BODY = {
  error: 'account_exists',
  message: 'An account with this e-mail already exists. Sign in, or use Forgot password to set a password.',
}

function request(body) {
  return { method: 'POST', headers: { 'user-agent': 'jest' }, socket: { remoteAddress: '127.0.0.1' }, body }
}

beforeEach(() => {
  fakeDb.collections.clear()
  createPublicSession.mockClear()
  logger.info.mockClear()
})

const googleOnly = () => ({
  id: 'u-google-1',
  email: 'user@example.com',
  name: 'Google User',
  role: 'user',
  status: 'active',
  socialProviders: { google: { id: 'g-123', email: 'user@example.com' } },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('POST /api/public/register for an existing e-mail', () => {
  test('refuses a social-only account and writes nothing', async () => {
    const users = fakeDb.collection('publicUsers')
    await users.insertOne(googleOnly())
    const before = JSON.stringify(users.docs)

    const res = createResponse()
    await handler(request({ email: ' User@Example.com ', password: 'attacker-chosen-1', name: 'Attacker' }), res)

    expect(res.statusCode).toBe(409)
    expect(res.body).toEqual(ACCOUNT_EXISTS_BODY)
    expect(res.headers['Set-Cookie']).toBeUndefined()
    expect(createPublicSession).not.toHaveBeenCalled()
    expect(JSON.stringify(users.docs)).toBe(before)
    expect(users.calls.filter((c) => c.op !== 'findOne' && c.op !== 'find' && c.op !== 'insertOne')).toEqual([])
  })

  test('refuses a password account with the same body', async () => {
    await fakeDb.collection('publicUsers').insertOne({ ...googleOnly(), socialProviders: undefined, passwordHash: '$2a$12$x' })
    const res = createResponse()
    await handler(request({ email: 'user@example.com', password: 'whatever-123', name: 'Someone' }), res)
    expect(res.statusCode).toBe(409)
    expect(res.body).toEqual(ACCOUNT_EXISTS_BODY)
  })

  test('an account with an empty passwordHash is still an existing account', async () => {
    await fakeDb.collection('publicUsers').insertOne({ ...googleOnly(), passwordHash: '' })
    const res = createResponse()
    await handler(request({ email: 'user@example.com', password: 'whatever-123', name: 'Someone' }), res)
    expect(res.statusCode).toBe(409)
  })

  test('answers 400 for non-string password', async () => {
    const res = createResponse()
    await handler(request({ email: 'new@example.com', password: 12345678, name: 'Someone' }), res)
    expect(res.statusCode).toBe(400)
    const res2 = createResponse()
    await handler(request({ email: { $ne: null }, password: 'long-enough-1', name: 'Someone' }), res2)
    expect(res2.statusCode).toBe(400)
  })

  test('creates a new account with 201 and a cookie', async () => {
    const res = createResponse()
    await handler(request({ email: 'New@Example.com', password: 'long-enough-1', name: 'New User' }), res)
    expect(res.statusCode).toBe(201)
    expect(Object.keys(res.body).sort()).toEqual(['message', 'success', 'user'])
    expect(Object.keys(res.body.user).sort()).toEqual(['createdAt', 'email', 'id', 'name', 'role'])
    expect(res.body.user.email).toBe('new@example.com')
    expect(res.headers['Set-Cookie']).toContain('public-session=')
    const created = logger.info.mock.calls.find(([, f]) => f?.event === 'sso_register_created')
    expect(JSON.stringify(created)).not.toContain('new@example.com')
  })

  test('answers 409 on an insert race', async () => {
    const spy = jest.spyOn(fakeDb.collection('publicUsers'), 'findOne')
    // First lookup (route) misses, the re-check inside createPublicUser hits.
    spy.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'other' })
    const res = createResponse()
    await handler(request({ email: 'race@example.com', password: 'long-enough-1', name: 'Racer' }), res)
    expect(res.statusCode).toBe(409)
    expect(res.body).toEqual(ACCOUNT_EXISTS_BODY)
    expect(res.headers['Set-Cookie']).toBeUndefined()
    spy.mockRestore()
  })

  test('no response carries loginMethods or isAccountLinking', async () => {
    await fakeDb.collection('publicUsers').insertOne(googleOnly())
    const res = createResponse()
    await handler(request({ email: 'user@example.com', password: 'whatever-123', name: 'Someone' }), res)
    expect(JSON.stringify(res.body)).not.toMatch(/loginMethods|isAccountLinking/)
  })

  test('addPasswordToAccount no longer exists', async () => {
    const linking = await import('../lib/accountLinking.mjs')
    expect(linking.addPasswordToAccount).toBeUndefined()
    expect(typeof publicUsers.createPublicUser).toBe('function')
  })
})
