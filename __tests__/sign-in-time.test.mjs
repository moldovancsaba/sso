import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))

const { createAuthorizationCode } = await import('../lib/oauth/codes.mjs')
const { createPublicSession, getAuthTime } = await import('../lib/publicSessions.mjs')
const { default: completeLogin } = await import('../pages/api/admin/complete-oauth-login.js')
const { default: sessionStatus } = await import('../pages/api/users/session-status.js')

const code_verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const code_challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
const redirect_uri = 'https://sso.example.test/admin/callback'
const sessions = () => fakeDb.collection('publicSessions').docs

beforeEach(async () => {
  fakeDb.collections.clear()
  await fakeDb.collection('publicUsers').insertOne({ id: 'u1', email: 'ann@example.test' })
  await fakeDb.collection('appPermissions').insertOne({
    userId: 'u1', clientId: 'sso-admin-dashboard', hasAccess: true, status: 'approved', role: 'admin',
  })
})

async function exchange(auth_time) {
  const code = await createAuthorizationCode({ client_id: 'sso-admin-dashboard', user_id: 'u1', redirect_uri, scope: 'openid', auth_time, code_challenge })
  const res = createResponse()
  await completeLogin({ method: 'POST', headers: {}, socket: {}, body: { code, redirect_uri, code_verifier } }, res)
  expect(res.statusCode).toBe(200)
  return sessions().at(-1).authenticatedAt
}

test('exchanging a code keeps the time of the real sign-in', async () => {
  const signedInAt = new Date(Date.now() - 86400000).toISOString()
  const token = await createPublicSession('u1', { authenticatedAt: signedInAt })
  const time = await getAuthTime({ headers: { cookie: `public-session=${token}` } }, 'u1')
  expect(new Date(time).toISOString()).toBe(signedInAt)
  expect(new Date(await exchange(time)).toISOString()).toBe(signedInAt)
})

test.each([
  ['no verifier', code_challenge, undefined],
  ['another verifier', code_challenge, 'x'.repeat(43)],
  ['a code issued without a challenge', undefined, code_verifier],
])('the admin sign-in is not finished with %s', async (_, challenge, verifier) => {
  const code = await createAuthorizationCode({ client_id: 'sso-admin-dashboard', user_id: 'u1', redirect_uri, scope: 'openid', code_challenge: challenge })
  const res = createResponse()
  await completeLogin({ method: 'POST', headers: {}, socket: {}, body: { code, redirect_uri, code_verifier: verifier } }, res)
  expect(res.statusCode).toBe(400)
  expect(sessions()).toHaveLength(0)
})

test('an unknown time counts as long ago, never as now', async () => {
  expect(new Date(await exchange(undefined)).getTime()).toBe(0)
})

test('the session check tells "never signed in" from "ended"', async () => {
  const status = async (cookie) => {
    const res = createResponse()
    await sessionStatus({ method: 'GET', headers: cookie ? { cookie } : {}, cookies: cookie ? { 'public-session': cookie.split('=')[1] } : {} }, res)
    return res.body.status
  }
  const token = await createPublicSession('u1')
  expect(await status()).toBe('none')
  expect(await status(`public-session=${token}`)).toBe('active')
  sessions()[0].expiresAt = '2020-01-01T00:00:00.000Z'
  expect(await status(`public-session=${token}`)).toBe('expired')
})
