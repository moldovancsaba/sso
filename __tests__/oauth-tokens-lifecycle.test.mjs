import { jest } from '@jest/globals'
import { generateKeyPairSync } from 'node:crypto'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})
process.env.SSO_JWT_PRIVATE_KEY = keys.privateKey
process.env.SSO_JWT_PUBLIC_KEY = keys.publicKey

const fakeDb = new FakeDb()
let dbDown = false
jest.unstable_mockModule('../lib/db.mjs', () => ({
  getDb: async () => { if (dbDown) throw new Error('db down'); return fakeDb },
}))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))

const { generateAccessToken, generateRefreshToken, verifyAccessToken, decodeToken } = await import('../lib/oauth/tokens.mjs')
const { registerClient, updateClient } = await import('../lib/oauth/clients.mjs')
const { createAuthorizationCode } = await import('../lib/oauth/codes.mjs')
const { validateAuthorizationRequest } = await import('../lib/oauth/authorizationValidation.mjs')
const { default: tokenRoute } = await import('../pages/api/oauth/token.js')
const { default: revokeRoute } = await import('../pages/api/oauth/revoke.js')
const { default: introspectRoute } = await import('../pages/api/oauth/introspect.js')

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
const redirect_uri = 'https://app.example.test/cb'
const scope = 'openid offline_access'
const rows = () => fakeDb.collection('refreshTokens').docs
const live = () => rows().filter((row) => !row.revoked_at)
let pub, other, conf, secret

const register = (extra) => registerClient({ name: 'App', redirect_uris: [redirect_uri], allowed_scopes: scope.split(' '), owner_user_id: 'o1', ...extra })

beforeEach(async () => {
  dbDown = false
  fakeDb.collections.clear()
  await fakeDb.collection('publicUsers').insertOne({ id: 'u1', email: 'ann@example.test', status: 'active' })
  pub = (await register({ token_endpoint_auth_method: 'none' })).client.client_id
  other = (await register({ token_endpoint_auth_method: 'none' })).client.client_id
  const registered = await register({})
  conf = registered.client.client_id
  secret = registered.client_secret
})

async function post(route, body) {
  const res = createResponse()
  await route({ method: 'POST', headers: {}, socket: {}, body }, res)
  return res
}
const refresh = (refresh_token, client_id = pub, extra = {}) => post(tokenRoute, { grant_type: 'refresh_token', refresh_token, client_id, ...extra })
const newGrant = async (clientId = pub) => {
  const access = await generateAccessToken({ userId: 'u1', clientId, scope })
  return { access: access.token, refresh: (await generateRefreshToken({ userId: 'u1', clientId, scope, accessTokenJti: access.jti })).token }
}
const rotatedLongAgo = () => rows().forEach((row) => { if (row.revoked_at) row.revoked_at = new Date(Date.now() - 60_000).toISOString() })

describe('PKCE', () => {
  const ask = (client_id, extra) => validateAuthorizationRequest({ client_id, redirect_uri, scope: 'openid', ...extra })

  test('a public client needs an S256 challenge, whatever its record says', async () => {
    expect((await updateClient(pub, { require_pkce: false }, 'o1')).require_pkce).toBe(true)
    fakeDb.collection('oauthClients').docs.find((c) => c.client_id === pub).require_pkce = false
    expect((await ask(pub)).valid).toBe(false)
    expect((await ask(pub, { code_challenge: VERIFIER, code_challenge_method: 'plain' })).valid).toBe(false)
    expect((await ask(pub, { code_challenge: 'short', code_challenge_method: 'S256' })).valid).toBe(false)
    expect((await ask(pub, { code_challenge: CHALLENGE, code_challenge_method: 'S256' })).valid).toBe(true)
  })

  test('a client with a secret works without PKCE, as before', async () => {
    expect((await ask(conf)).valid).toBe(true)
    const code = await createAuthorizationCode({ client_id: conf, user_id: 'u1', redirect_uri, scope: 'openid' })
    expect((await post(tokenRoute, { grant_type: 'authorization_code', code, redirect_uri, client_id: conf, client_secret: secret })).statusCode).toBe(200)
  })

  test('a public client exchanges only a code that carries a challenge', async () => {
    const exchange = async (code_challenge) => {
      const code = await createAuthorizationCode({ client_id: pub, user_id: 'u1', redirect_uri, scope: 'openid', code_challenge })
      return (await post(tokenRoute, { grant_type: 'authorization_code', code, redirect_uri, client_id: pub, code_verifier: VERIFIER })).statusCode
    }
    expect(await exchange(CHALLENGE)).toBe(200)
    expect(await exchange(undefined)).toBe(400)
  })
})

describe('refresh', () => {
  test('always gives a new token that works, also for a narrower scope', async () => {
    const first = await refresh((await newGrant()).refresh, pub, { scope: 'openid' })
    expect([first.statusCode, first.body.scope]).toEqual([200, 'openid'])
    const second = await refresh(first.body.refresh_token)
    expect([second.statusCode, second.body.scope]).toEqual([200, scope])
    expect(await verifyAccessToken(second.body.access_token)).toBeTruthy()
  })

  test('two refreshes at the same time both succeed and stay one family', async () => {
    const { refresh: token } = await newGrant()
    const both = await Promise.all([refresh(token), refresh(token)])
    expect(both.map((res) => res.statusCode)).toEqual([200, 200])
    expect(new Set(rows().map((row) => row.family_id)).size).toBe(1)
    for (const res of both) expect((await refresh(res.body.refresh_token)).statusCode).toBe(200)
  })

  test.each([true, false])('a later second use ends the whole family (family recorded: %s)', async (recorded) => {
    const { refresh: token } = await newGrant()
    const next = (await refresh((await refresh(token)).body.refresh_token)).body
    const unrelated = (await newGrant()).refresh
    if (!recorded) rows().forEach((row) => { delete row.family_id })
    rotatedLongAgo()
    expect((await refresh(token)).statusCode).toBe(400)
    expect((await refresh(next.refresh_token)).statusCode).toBe(400)
    expect(await verifyAccessToken(next.access_token)).toBeNull()
    expect((await refresh(unrelated)).statusCode).toBe(200)
  })

  test('after sign-out the token before the last one does not work either', async () => {
    const { refresh: token } = await newGrant()
    const next = (await refresh(token)).body.refresh_token
    await post(revokeRoute, { token: next, client_id: pub })
    expect((await refresh(token)).statusCode).toBe(400)
    expect(live()).toHaveLength(0)
  })

  test('the token of another client is refused and stays valid', async () => {
    const { refresh: token } = await newGrant()
    expect((await refresh(token, other)).statusCode).toBe(400)
    expect((await refresh(token)).statusCode).toBe(200)
  })

  test('a token that could not be replaced can be used again, and a fault is not "invalid"', async () => {
    const { refresh: token } = await newGrant()
    const insert = jest.spyOn(fakeDb.collection('refreshTokens'), 'insertOne').mockRejectedValueOnce(new Error('disk full'))
    const res = await refresh(token)
    insert.mockRestore()
    expect([res.statusCode, JSON.stringify(res.body).includes('disk')]).toEqual([500, false])
    expect(live()).toHaveLength(1)
    expect((await refresh(token)).statusCode).toBe(200)
  })
})

describe('revoke and introspect', () => {
  test('a public client ends its own access token without a secret; another client cannot', async () => {
    const { access } = await newGrant()
    expect((await post(revokeRoute, { token: access, client_id: other })).statusCode).toBe(200)
    expect(await verifyAccessToken(access)).toBeTruthy()
    expect((await post(revokeRoute, { token: access, token_type_hint: 'access_token', client_id: pub })).statusCode).toBe(200)
    expect(await verifyAccessToken(access)).toBeNull()
    expect(fakeDb.collection('revokedAccessTokens').docs[0].expires_at.getTime()).toBeGreaterThan(Date.now())
  })

  test('a client with a secret must send it', async () => {
    const { refresh: token } = await newGrant(conf)
    expect((await post(revokeRoute, { token, client_id: conf })).statusCode).toBe(400)
    expect((await post(revokeRoute, { token, client_id: conf, client_secret: 'wrong' })).statusCode).toBe(401)
    expect(live()).toHaveLength(1)
    expect((await post(revokeRoute, { token, client_id: conf, client_secret: secret })).statusCode).toBe(200)
    expect(live()).toHaveLength(0)
  })

  test('without the database a token is not accepted and a revocation is not confirmed', async () => {
    const { access } = await newGrant()
    dbDown = true
    expect(await verifyAccessToken(access)).toBeNull()
    expect((await post(revokeRoute, { token: access, client_id: pub })).statusCode).toBe(503)
  })

  test('introspection answers only for tokens of the caller, and changes nothing', async () => {
    const own = await newGrant(conf)
    const foreign = await newGrant(pub)
    const active = async (token) => (await post(introspectRoute, { token, client_id: conf, client_secret: secret })).body.active
    const before = JSON.stringify(rows())
    expect(await Promise.all([own.access, own.refresh, foreign.access, foreign.refresh].map(active))).toEqual([true, true, false, false])
    expect(JSON.stringify(rows())).toBe(before)
  })

  test('an access token never lives longer than configured', async () => {
    const { iat, exp } = decodeToken((await generateAccessToken({ userId: 'u1', clientId: pub, scope, expiresIn: 365 * 86400 })).token)
    expect(exp - iat).toBe(3600)
  })
})
