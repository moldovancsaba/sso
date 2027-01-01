import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// An unusable magic link lands on the login page, or on /admin for an admin link, with one generic message,
// never a hand-written HTML response and never a session cookie.
const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ loginRateLimiter: jest.fn(), loginAddressRateLimiter: jest.fn(), linkRateLimiter: jest.fn(), strictRateLimiter: jest.fn() }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  logSessionCreated: jest.fn(),
  logSessionRevoked: jest.fn(),
  logLoginSuccess: jest.fn(),
  logLoginFailure: jest.fn(),
  logSecurityEvent: jest.fn(),
}))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail: jest.fn(async () => ({ success: true })) }))

const { default: publicMagicLogin } = await import('../pages/api/public/magic-login.js')
const { default: adminMagicLogin } = await import('../pages/api/admin/magic-login.js')
const { loginErrorMessage } = await import('../lib/loginErrors.mjs')
const { MAGIC_LINK_INVALID_MESSAGE, magicLinkInvalidLoginPath } = await import('../lib/magicLinkStatus.mjs')
const { ACCOUNT_DISABLED_MESSAGE } = await import('../lib/userStatus.mjs')

beforeAll(() => {
  process.env.SSO_PUBLIC_MAGIC_SECRET = 'unit-test-public-magic'
  process.env.SSO_ADMIN_MAGIC_SECRET = 'unit-test-admin-magic'
})
afterAll(() => {
  delete process.env.SSO_PUBLIC_MAGIC_SECRET
  delete process.env.SSO_ADMIN_MAGIC_SECRET
})
beforeEach(() => fakeDb.collections.clear())

const get = (token) => ({ method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' }, query: { token } })

describe('an unusable magic link redirects to a sign-in page', () => {
  test.each([
    ['public', publicMagicLogin, '/login?error=magic_link_invalid'],
    ['admin', adminMagicLogin, '/admin?error=magic_link_invalid'],
  ])('%s: a forged token -> 302 to its sign-in page, no cookie, no HTML body', async (_name, handler, path) => {
    const res = createResponse()
    await handler(get('not-a-real.token'), res)
    expect(res.statusCode).toBe(302)
    expect(res.redirectUrl).toBe(path)
    expect(res.headers['Set-Cookie']).toBeUndefined()
    expect(String(res.body ?? '')).not.toContain('<html')
  })

  test('the path helper and the login page agree on the code', () => {
    expect(magicLinkInvalidLoginPath()).toBe('/login?error=magic_link_invalid')
  })
})

describe('login page error codes', () => {
  const propsFor = async (error) => loginErrorMessage(error)

  test('magic_link_invalid shows the generic magic-link message', async () => {
    expect(await propsFor('magic_link_invalid')).toBe(MAGIC_LINK_INVALID_MESSAGE)
  })

  test('account_disabled keeps its message', async () => {
    expect(await propsFor('account_disabled')).toBe(ACCOUNT_DISABLED_MESSAGE)
  })

  test.each([undefined, 'unknown', 'toString', 'constructor', '__proto__'])('%s shows no message', async (error) => {
    expect(await propsFor(error)).toBeNull()
  })
})
