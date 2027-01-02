import { readdirSync, readFileSync } from 'node:fs'
import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// Every record here is written by the code that writes it in production, so a deletion that looks
// for another field name fails this test.
const fakeDb = new FakeDb()
const admin = { id: 'admin-1', role: 'admin' }
let signedIn
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/auth.mjs', () => ({ requireUnifiedAdmin: async () => admin }))
jest.unstable_mockModule('../lib/publicSessions.mjs', () => ({
  getPublicUserFromRequest: async () => signedIn, revokeAllUserSessions: jest.fn(),
}))
jest.unstable_mockModule('../lib/middleware/csrf.mjs', () => ({ validateRequestOrigin: () => ({ valid: true }) }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }))

const { createAuthorizationCode, validateAndConsumeCode } = await import('../lib/oauth/codes.mjs')
const { generateRefreshToken } = await import('../lib/oauth/tokens.mjs')
const { recordUserConsent } = await import('../lib/oauth/consents.mjs')
const { deleteSsoSubject } = await import('../lib/privacy/erasureCoordinator.mjs')
const { default: adminUser } = await import('../pages/api/admin/public-users/[id].js')
const { default: list } = await import('../pages/api/public/authorizations/index.js')
const { default: revoke } = await import('../pages/api/public/authorizations/[clientId].js')

const OAUTH = ['authorizationCodes', 'refreshTokens', 'userConsents']
const ofUser = (id) => Object.fromEntries([...OAUTH, 'appPermissions'].map((name) => [
  name, fakeDb.collection(name).docs.filter((doc) => (doc.user_id || doc.userId) === id).length,
]))
const call = async (handler, method, query = {}) => {
  const res = createResponse()
  await handler({ method, query, headers: {}, cookies: {} }, res)
  return res
}

async function signInToApp(userId, clientId, scope = 'openid email offline_access') {
  const code = await createAuthorizationCode({ client_id: clientId, user_id: userId, redirect_uri: 'https://a.test/cb', scope })
  await generateRefreshToken({ clientId, userId, scope, accessTokenJti: 'jti' })
  await recordUserConsent(userId, clientId, scope)
  return code
}

beforeEach(async () => {
  fakeDb.collections.clear()
  for (const id of ['u1', 'u2']) {
    await fakeDb.collection('publicUsers').insertOne({ id, email: `${id}@example.test` })
    await fakeDb.collection('appPermissions').insertOne({ userId: id, clientId: 'sso-admin-dashboard' })
    await signInToApp(id, 'app-one')
    await signInToApp(id, 'app-two')
  }
  await fakeDb.collection('oauthClients').insertOne({ client_id: 'app-one', name: 'App One' })
  signedIn = { id: 'u1' }
})

const NOTHING = { authorizationCodes: 0, refreshTokens: 0, userConsents: 0, appPermissions: 0 }
const ALL = { authorizationCodes: 2, refreshTokens: 2, userConsents: 2, appPermissions: 1 }

test('the admin deletion removes every record of this user and none of another', async () => {
  expect(ofUser('u1')).toEqual(ALL)
  expect((await call(adminUser, 'DELETE', { id: 'u1' })).statusCode).toBe(200)
  expect(ofUser('u1')).toEqual(NOTHING)
  expect(ofUser('u2')).toEqual(ALL)
})

test('the approved privacy deletion removes the same records', async () => {
  expect(await deleteSsoSubject({ subject: { kind: 'sso_user', id: 'u1' } })).toBe('deleted')
  expect(ofUser('u1')).toEqual(NOTHING)
  expect(ofUser('u2')).toEqual(ALL)
  expect(await deleteSsoSubject({ subject: { kind: 'sso_user', id: 'u1' } })).toBe('not_found')
})

test('a user sees the apps they allowed and can revoke one', async () => {
  const before = (await call(list, 'GET')).body.authorizations
  expect(before.map((item) => item.clientName).sort()).toEqual(['App One', 'app-two'])
  expect(before[0].scopeNames).toEqual(['Sign-in', 'Email', 'Stay signed in'])

  expect((await call(revoke, 'DELETE', { clientId: 'app-one' })).body).toEqual({ success: true, refreshTokensRevoked: 1 })
  expect((await call(list, 'GET')).body.authorizations.map((item) => item.clientId)).toEqual(['app-two'])
  const live = fakeDb.collection('refreshTokens').docs.filter((token) => !token.revoked_at)
  expect(live.map((token) => `${token.user_id} ${token.client_id}`).sort()).toEqual(['u1 app-two', 'u2 app-one', 'u2 app-two'])

  expect((await call(revoke, 'DELETE', { clientId: 'app-one' })).statusCode).toBe(404)
  expect((await call(revoke, 'DELETE', { clientId: ['a', 'b'] })).statusCode).toBe(400)
})

test('a code not used yet does not survive the revocation', async () => {
  const code = await signInToApp('u1', 'app-one')
  await call(revoke, 'DELETE', { clientId: 'app-one' })
  expect(await validateAndConsumeCode({ code, client_id: 'app-one', redirect_uri: 'https://a.test/cb' })).toBeNull()
})

test('no code asks these collections for a user by the field name of the others', () => {
  const root = new URL('..', import.meta.url).pathname
  const wrong = ['lib', 'pages'].flatMap((dir) => readdirSync(`${root}${dir}`, { recursive: true }).map((name) => `${dir}/${name}`))
    .filter((file) => /\.m?js$/.test(file))
    .filter((file) => /collection\('(?:authorizationCodes|refreshTokens|userConsents)'\)\s*\.\w+\(\{\s*(?:userId|clientId)\b/.test(readFileSync(`${root}${file}`, 'utf8')))
  expect(wrong).toEqual([])
})
