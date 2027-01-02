import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))

const { createPublicSession } = await import('../lib/publicSessions.mjs')
const { createSession } = await import('../lib/sessions.mjs')
const { resolveAdminIdentity, requireUnifiedAdmin } = await import('../lib/auth.mjs')
const { default: session } = await import('../pages/api/public/session.js')
const { default: checkAccess } = await import('../pages/api/admin/check-access.js')
const { default: authorize } = await import('../pages/api/oauth/authorize.js')
const { default: logout } = await import('../pages/api/oauth/logout.js')

const HOUR = 3600000
const DAY = 24 * HOUR
const ago = (ms) => new Date(Date.now() - ms).toISOString()
const sessions = () => fakeDb.collection('publicSessions').docs
const originalEnv = process.env
let token

beforeEach(async () => {
  process.env = { ...originalEnv, NODE_ENV: 'production' }
  fakeDb.collections.clear()
  await fakeDb.collection('publicUsers').insertOne({ id: 'u1', email: 'ann@example.test' })
  await fakeDb.collection('appPermissions').insertOne({ userId: 'u1', clientId: 'sso-admin-dashboard', hasAccess: true, status: 'approved', role: 'admin' })
  await fakeDb.collection('oauthClients').insertOne({
    client_id: 'sso-admin-dashboard', name: 'Admin', status: 'active', redirect_uris: ['https://sso.example.test/admin/callback'],
    allowed_scopes: ['openid'], require_pkce: false,
  })
  await fakeDb.collection('userConsents').insertOne({ user_id: 'u1', client_id: 'sso-admin-dashboard', scope: 'openid', revoked_at: null })
  token = await createPublicSession('u1')
})
afterEach(() => { process.env = originalEnv })

async function call(handler, cookie, query = {}) {
  const res = createResponse()
  await handler({ method: 'GET', headers: { cookie }, socket: {}, query }, res)
  return res
}
const signedIn = (ms) => Object.assign(sessions()[0], { createdAt: ago(ms), authenticatedAt: ago(ms) })
const current = () => `__Host-public-session=${token}`

test('the old cookie works and is exchanged for the same session', async () => {
  signedIn(10 * DAY)
  const res = await call(session, `public-session=${token}`)
  expect(res.statusCode).toBe(200)
  const [fresh, old] = res.headers['Set-Cookie']
  const maxAge = Number(fresh.match(/^__Host-public-session=([^;]+); Max-Age=(\d+);/)[2])
  expect(fresh).toContain(`=${token};`)
  expect(Math.abs(maxAge - 20 * DAY / 1000)).toBeLessThan(5)
  expect(old).toContain('public-session=; Max-Age=0')
  expect((await call(session, current())).headers['Set-Cookie']).toBeUndefined()
})

test('a session ends 30 days after the sign-in, also when it was used every day', async () => {
  Object.assign(signedIn(30 * DAY - HOUR), { expiresAt: ago(-29 * DAY) })
  expect((await call(session, current())).statusCode).toBe(200)
  expect(Date.parse(sessions()[0].expiresAt)).toBeLessThan(Date.now() + HOUR + 1000)

  Object.assign(signedIn(30 * DAY + HOUR), { expiresAt: ago(-29 * DAY) })
  const res = await call(session, `public-session=${token}`)
  expect(res.statusCode).toBe(401)
  expect(res.headers['Set-Cookie']).toBeUndefined()
})

test('admin access ends 12 hours after the sign-in, ordinary use goes on', async () => {
  signedIn(12 * HOUR - 60000)
  expect((await call(checkAccess, current())).statusCode).toBe(200)

  signedIn(12 * HOUR + 60000)
  const refused = await call(checkAccess, current())
  expect([refused.statusCode, refused.body.error.code]).toEqual([401, 'REAUTH_REQUIRED'])
  const res = createResponse()
  expect(await requireUnifiedAdmin({ method: 'GET', headers: { cookie: current() } }, res)).toBeNull()
  expect([res.statusCode, res.body.error.code]).toEqual([401, 'REAUTH_REQUIRED'])
  expect((await call(session, current())).statusCode).toBe(200)
})

test('the admin sign-in asks again after 12 hours, and only then', async () => {
  const query = { response_type: 'code', client_id: 'sso-admin-dashboard', redirect_uri: 'https://sso.example.test/admin/callback', scope: 'openid', state: 's', code_challenge: 'c'.repeat(43) }
  signedIn(13 * HOUR)
  expect((await call(authorize, current(), query)).redirectUrl).toMatch(/^\/login\?oauth_request=.*&error=admin_sign_in_again$/)
  signedIn(HOUR)
  expect((await call(authorize, current(), query)).redirectUrl).toMatch(/^https:\/\/sso\.example\.test\/admin\/callback\?code=/)
  // A request without a challenge starts again on /admin, which adds one.
  expect((await call(authorize, current(), { ...query, code_challenge: undefined })).redirectUrl).toBe('/admin?redirect=%2Fadmin%2Fdashboard')
})

test('the older admin session also ends after 12 hours', async () => {
  await fakeDb.collection('users').insertOne({ id: 'a1', email: 'a@example.test', role: 'admin' })
  const created = await createSession('a1', 'a@example.test', 'admin', 7 * DAY / 1000)
  const cookie = Buffer.from(JSON.stringify({ token: created.token, expiresAt: created.expiresAt, userId: 'a1', role: 'admin' })).toString('base64')
  const req = { headers: { cookie: `admin-session=${encodeURIComponent(cookie)}` } }
  const res = createResponse()
  expect((await resolveAdminIdentity(req, res)).user.id).toBe('a1')
  expect(res.headers['Set-Cookie'][0]).toMatch(/^__Host-admin-session=/)
  fakeDb.collection('adminSessions').docs[0].createdAt = ago(13 * HOUR)
  expect(await resolveAdminIdentity(req)).toBeNull()
})

test.each(['public-session', '__Host-public-session'])('signing out with %s ends the session and clears both cookies', async (name) => {
  const res = await call(logout, `${name}=${token}`)
  expect(sessions()).toHaveLength(0)
  expect(res.headers['Set-Cookie'].every((cookie) => cookie.includes('=; Max-Age=0'))).toBe(true)
  expect(res.headers['Set-Cookie']).toHaveLength(3)
})
