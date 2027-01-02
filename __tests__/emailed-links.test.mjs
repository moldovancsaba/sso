import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// An e-mailed link is used up by the button of the page /magic-link, once, and never by opening it.
const fakeDb = new FakeDb()
const sendEmail = jest.fn(async () => ({ success: true }))
const limiter = jest.fn(async () => {})
const nothing = () => jest.fn()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: limiter }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({
  default: { info: nothing(), warn: nothing(), error: nothing(), debug: nothing() },
  logSessionCreated: nothing(), logSessionRevoked: nothing(), logLoginSuccess: nothing(), logLoginFailure: nothing(), logSecurityEvent: nothing(), logRateLimitExceeded: nothing(),
}))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail, isMailServiceUp: async () => true }))

const { default: publicLogin } = await import('../pages/api/public/magic-login.js')
const { default: adminLogin } = await import('../pages/api/admin/magic-login.js')
const { default: adminScriptLink } = await import('../pages/api/admin/magic-link.js')
const { default: requestLink } = await import('../pages/api/public/request-magic-link.js')
const { default: resend } = await import('../pages/api/public/resend-verification.js')
const { createMagicToken, createPublicMagicToken } = await import('../lib/magic.mjs')
const { loginErrorMessage } = await import('../lib/loginErrors.mjs')
const { ACCOUNT_DISABLED_MESSAGE } = await import('../lib/userStatus.mjs')

const ENV = { SSO_PUBLIC_MAGIC_SECRET: 'unit-public', SSO_ADMIN_MAGIC_SECRET: 'unit-admin' }
beforeAll(() => Object.assign(process.env, ENV))
afterAll(() => Object.keys(ENV).forEach((key) => delete process.env[key]))
beforeEach(() => { fakeDb.collections.clear(); sendEmail.mockClear(); limiter.mockClear() })

const users = () => fakeDb.collection('publicUsers')
const call = async (handler, request) => {
  const res = createResponse()
  await handler({ method: 'POST', headers: {}, socket: {}, query: {}, ...request }, res)
  return res
}
const press = (handler, token, more = {}) => call(handler, { body: { token }, ...more })

test.each([
  ['public', publicLogin, { token: 'a.b' }, 'kind=public&token=a.b'],
  ['admin', adminLogin, { token: 'a.b', redirect_uri: '/admin/users' }, 'kind=admin&token=a.b&redirect=%2Fadmin%2Fusers'],
  ['admin script', adminScriptLink, { t: 'a.b' }, 'kind=admin-script&token=a.b'],
])('the earlier %s address leads to the page and uses nothing up', async (_name, handler, query, params) => {
  const res = await call(handler, { method: 'GET', query })
  expect([res.statusCode, res.redirectUrl]).toEqual([302, `/magic-link?${params}`])
  expect(fakeDb.collections.size).toBe(0)
  expect(limiter).not.toHaveBeenCalled()
})

test('a user link signs in once; of two requests at the same time only one succeeds', async () => {
  await users().insertOne({ id: 'u1', email: 'ann@example.test' })
  const { token } = await createPublicMagicToken({ email: 'ann@example.test', redirectUri: '/account' })
  const both = await Promise.all([press(publicLogin, token), press(publicLogin, token)])
  expect(both.map((res) => res.statusCode).sort()).toEqual([200, 410])
  const [ok, no] = both.sort((a, b) => a.statusCode - b.statusCode)
  expect(ok.body).toEqual({ ok: true, redirect: '/account' })
  expect(ok.headers['Set-Cookie']).toBeDefined()
  expect(no.body.error).toBe('already_used')
  expect(no.headers['Set-Cookie']).toBeUndefined()
  expect(users().docs[0]).toMatchObject({ emailVerified: true, emailVerifiedAt: expect.any(String) })
})

test.each([adminLogin, adminScriptLink])('an admin link signs in once', async (handler) => {
  await fakeDb.collection('users').insertOne({ id: 'a1', email: 'boss@example.test', role: 'admin' })
  const { token } = await createMagicToken('boss@example.test')
  expect((await press(handler, token)).body).toEqual({ ok: true, redirect: '/admin' })
  expect((await press(handler, token)).statusCode).toBe(410)
})

test('the script link keeps to the list of allowed addresses', async () => {
  process.env.SSO_ADMIN_MAGIC_ALLOWED_EMAILS = 'other@example.test'
  await fakeDb.collection('users').insertOne({ id: 'a1', email: 'boss@example.test', role: 'admin' })
  const res = await press(adminScriptLink, (await createMagicToken('boss@example.test')).token)
  delete process.env.SSO_ADMIN_MAGIC_ALLOWED_EMAILS
  expect(res.statusCode).toBe(400)
  expect(res.headers['Set-Cookie']).toBeUndefined()
})

test('a link of another kind, a changed or an old link is refused and nothing is marked', async () => {
  process.env.SSO_PUBLIC_MAGIC_SECRET = ENV.SSO_ADMIN_MAGIC_SECRET // the type decides, also with one secret
  const { token: wrongKind } = await createPublicMagicToken({ typ: 'email_verification', email: 'boss@example.test' })
  const { token: old } = await createPublicMagicToken({ email: 'ann@example.test', ttlSeconds: -1 })
  const answers = [await press(adminLogin, wrongKind), await press(publicLogin, `${wrongKind}x`), await press(publicLogin, undefined), await press(publicLogin, old)]
  process.env.SSO_PUBLIC_MAGIC_SECRET = ENV.SSO_PUBLIC_MAGIC_SECRET
  expect(answers.map((res) => [res.statusCode, res.body.error])).toEqual([
    [400, 'invalid_token'], [400, 'invalid_token'], [400, 'invalid_token'], [410, 'expired'],
  ])
  expect(fakeDb.collection('publicMagicTokens').docs.every((doc) => doc.usedAt === null)).toBe(true)
})

test('the button works only on our own page', async () => {
  const { token } = await createPublicMagicToken({ email: 'ann@example.test' })
  const res = await press(publicLogin, token, { headers: { origin: 'https://elsewhere.example' } })
  expect(res.statusCode).toBe(403)
  expect(fakeDb.collection('publicMagicTokens').docs[0].usedAt).toBeNull()
})

describe('the password of an account whose address was not confirmed', () => {
  const account = (emailVerified) => users().insertOne({ id: 'u1', email: 'ann@example.test', passwordHash: 'hash', ...(emailVerified !== undefined && { emailVerified }) })
  const signIn = async (typ) => press(publicLogin, (await createPublicMagicToken({ typ, email: 'ann@example.test' })).token)

  test('stays when the registration link is used', async () => {
    await account(false)
    expect((await signIn('email_verification')).body).toEqual({ ok: true, redirect: '/account' })
    expect(users().docs[0]).toMatchObject({ emailVerified: true, passwordHash: 'hash' })
  })

  test('goes when the person signs in with an ordinary link, who is told by e-mail', async () => {
    await account(false)
    await fakeDb.collection('refreshTokens').insertOne({ user_id: 'u1', revoked_at: null })
    expect((await signIn('public-magic')).statusCode).toBe(200)
    expect(users().docs[0].emailVerified).toBe(true)
    expect(users().docs[0].passwordHash).toBeUndefined()
    expect(fakeDb.collection('refreshTokens').docs[0].revoked_at).not.toBeNull()
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ann@example.test', subject: 'Your password was removed' }))
  })

  test('stays in an account from before the rule', async () => {
    await account(undefined)
    await signIn('public-magic')
    expect(users().docs[0]).toMatchObject({ emailVerified: true, passwordHash: 'hash' })
  })
})

test('asking for a link answers the same for every address, and the link opens the page', async () => {
  await users().insertOne({ id: 'u1', email: 'new@example.test', emailVerified: false })
  await users().insertOne({ id: 'u2', email: 'done@example.test', emailVerified: true })
  for (const [handler, mails] of [[resend, 1], [requestLink, 2]]) {
    sendEmail.mockClear()
    const answers = []
    for (const email of ['new@example.test', 'done@example.test', 'nobody@example.test']) answers.push(await call(handler, { body: { email } }))
    expect(new Set(answers.map((res) => JSON.stringify([res.statusCode, res.body]))).size).toBe(1)
    expect(sendEmail).toHaveBeenCalledTimes(mails)
    expect(sendEmail.mock.calls[0][0].text).toContain('/magic-link?kind=public&token=')
  }
})

test.each([['account_disabled', ACCOUNT_DISABLED_MESSAGE], [undefined, null], ['unknown', null], ['constructor', null], ['__proto__', null]])(
  'the login page knows the code %s', (code, message) => expect(loginErrorMessage(code)).toBe(message))
