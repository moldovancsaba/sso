import { jest } from '@jest/globals'
import bcrypt from 'bcryptjs'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// Session-creating routes against a fake DB with a disabled user: the documented status
// or redirect, and never a Set-Cookie.
const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ loginRateLimiter: jest.fn(), loginAddressRateLimiter: jest.fn(), linkRateLimiter: jest.fn() }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logSecurityEvent: jest.fn(), logRateLimitExceeded: jest.fn() }))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail: jest.fn(async () => ({ success: true })) }))

const { default: login } = await import('../pages/api/public/login.js')
const { default: magicLogin } = await import('../pages/api/public/magic-login.js')
const { createPublicMagicToken } = await import('../lib/magic.mjs')

const PASSWORD = ['correct', 'horse', 'battery'].join('-')
const MAGIC = 'unit-test-magic-secret'

beforeEach(async () => {
  fakeDb.collections.clear()
  process.env.SSO_PUBLIC_MAGIC_SECRET = MAGIC
  await fakeDb.collection('publicUsers').insertOne({
    id: 'u1', email: 'off@example.com', name: 'Off', status: 'disabled',
    passwordHash: await bcrypt.hash(PASSWORD, 4), loginCount: 0,
  })
})

afterAll(() => { delete process.env.SSO_PUBLIC_MAGIC_SECRET })

const post = (body) => ({ method: 'POST', headers: { 'user-agent': 'jest' }, socket: { remoteAddress: '127.0.0.1' }, body })

describe('session-creating routes refuse a disabled user', () => {
  test('password login: correct password -> 403 account_disabled, no cookie', async () => {
    const res = createResponse()
    await login(post({ email: 'off@example.com', password: PASSWORD }), res)
    expect(res.statusCode).toBe(403)
    expect(res.body.error).toBe('account_disabled')
    expect(res.headers['Set-Cookie']).toBeUndefined()
    expect(fakeDb.collection('publicSessions').docs).toHaveLength(0)
  })

  test('password login: wrong password -> generic 401, status not revealed', async () => {
    const res = createResponse()
    await login(post({ email: 'off@example.com', password: 'wrong-password' }), res)
    expect(res.statusCode).toBe(401)
    expect(JSON.stringify(res.body)).not.toContain('disabled')
  })

  test('e-mailed link: 403 account_disabled, no cookie', async () => {
    const { token } = await createPublicMagicToken({ email: 'off@example.com' })
    const res = createResponse()
    await magicLogin(post({ token }), res)
    expect([res.statusCode, res.body.error]).toEqual([403, 'account_disabled'])
    expect(res.headers['Set-Cookie']).toBeUndefined()
  })
})
