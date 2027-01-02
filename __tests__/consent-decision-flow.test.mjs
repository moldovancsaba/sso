import { jest } from '@jest/globals'
import { createHash } from 'crypto'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

process.env.SSO_BASE_URL = 'https://sso.example.test'

let fakeDb
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
const getAuthenticatedUser = jest.fn()
const generateIdToken = jest.fn(async (params) => ({ token: `id-token:${JSON.stringify({ nonce: params.nonce ?? null })}` }))

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger, logSecurityEvent: jest.fn() }))
jest.unstable_mockModule('../lib/unifiedAuth.mjs', () => ({ getAuthenticatedUser }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ apiRateLimiter: jest.fn() }))
jest.unstable_mockModule('../lib/oauth/userLookup.mjs', () => ({ findUserByUUID: jest.fn(async (id) => ({ id, status: 'active' })) }))
jest.unstable_mockModule('../lib/oauth/tokens.mjs', () => ({
  generateAccessToken: jest.fn(async () => ({ token: 'access', jti: 'j1' })),
  generateIdToken,
  generateRefreshToken: jest.fn(async () => ({ token: 'refresh' })),
  verifyRefreshToken: jest.fn(),
  rotateRefreshToken: jest.fn(),
  revokeRefreshToken: jest.fn(),
}))

const { default: authorize } = await import('../pages/api/oauth/authorize.js')
const { default: getRequest } = await import('../pages/api/oauth/authorization-requests/[id].js')
const { default: decide } = await import('../pages/api/oauth/authorization-requests/[id]/decision.js')
const { default: token } = await import('../pages/api/oauth/token.js')
const { __resetRedirectPolicyCacheForTests } = await import('../lib/redirectPolicy.mjs')

const CALLBACK = 'https://app.example.test/callback'
const VERIFIER = 'v'.repeat(64)
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url')
const USER_A = { id: 'user-a', name: 'Ada User', email: 'ada@example.test' }
const USER_B = { id: 'user-b', name: 'Bob User', email: 'bob@example.test' }

function signedIn(user) {
  getAuthenticatedUser.mockResolvedValue(user ? { user, userType: 'public' } : null)
}

async function startFlow(extra = {}) {
  const res = createResponse()
  await authorize({
    method: 'GET',
    headers: {},
    query: {
      response_type: 'code', client_id: 'client-1', redirect_uri: CALLBACK, scope: 'openid profile',
      state: 'state-xyz', nonce: 'nonce-123', code_challenge: CHALLENGE, code_challenge_method: 'S256', ...extra,
    },
  }, res)
  return res
}

async function call(handler, req) {
  const res = createResponse()
  await handler(req, res)
  return res
}

const view = (id) => call(getRequest, { method: 'GET', headers: {}, query: { id } })
const decision = (id, d) => call(decide, { method: 'POST', headers: { origin: 'http://localhost:5500' }, query: { id }, body: { decision: d } })

beforeEach(() => {
  jest.clearAllMocks()
  __resetRedirectPolicyCacheForTests()
  fakeDb = new FakeDb()
  fakeDb.collection('oauthClients').docs.push({
    client_id: 'client-1',
    name: 'App One',
    status: 'active',
    require_pkce: true,
    token_endpoint_auth_method: 'none',
    redirect_uris: [CALLBACK],
    allowed_scopes: ['openid', 'profile', 'email'],
    logo_uri: 'https://app.example.test/logo.png',
    homepage_uri: 'http://app.example.test/',
  })
  signedIn(USER_A)
})

describe('authorize -> stored request -> approve -> token', () => {
  test('authorize stores the request and redirects with only its id', async () => {
    const res = await startFlow()
    expect(res.statusCode).toBe(302)
    expect(res.redirectUrl).toMatch(/^\/oauth\/consent\?request_id=[A-Za-z0-9_-]{43}$/)
    expect(res.redirectUrl).not.toContain('request=')
    const [stored] = fakeDb.collection('authorizationRequests').docs
    expect(stored).toEqual(expect.objectContaining({
      user_id: 'user-a', client_id: 'client-1', redirect_uri: CALLBACK, scope: 'openid profile',
      state: 'state-xyz', nonce: 'nonce-123', code_challenge: CHALLENGE, code_challenge_method: 'S256',
    }))
    expect(logger.info).toHaveBeenCalledWith('authorization request stored', {
      event: 'sso_authz_request_stored', client_id: 'client-1', scope_count: 2, has_nonce: true,
    })
  })

  test('the view comes from the client record: https logo only, no e-mail, no redirect target in the client block', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    const res = await view(id)
    expect(res.statusCode).toBe(200)
    expect(res.body.client).toEqual({ name: 'App One', logo_uri: 'https://app.example.test/logo.png', homepage_uri: null })
    expect(res.body.user).toEqual({ name: 'Ada User' })
    expect(res.body.scopes.map((s) => s.name)).toEqual(['Sign-in', 'Profile'])
    expect(res.body.scopes[0]).toEqual(expect.objectContaining({ category: 'authentication', description: expect.any(String) }))
    expect(JSON.stringify(res.body)).not.toContain('ada@example.test')
    expect(res.body.switch_account_url.startsWith('/api/oauth/authorize?')).toBe(true)
  })

  test('approve stores consent with the validated scope, mints the code with the nonce, and the ID token carries it', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    const res = await decision(id, 'approve')
    expect(res.statusCode).toBe(200)

    const redirect = new URL(res.body.redirect_url)
    expect(`${redirect.origin}${redirect.pathname}`).toBe(CALLBACK)
    expect(redirect.searchParams.get('state')).toBe('state-xyz')
    const code = redirect.searchParams.get('code')
    expect(code).toMatch(/^[0-9a-f]{64}$/)

    const [codeRecord] = fakeDb.collection('authorizationCodes').docs
    expect(codeRecord).toEqual(expect.objectContaining({
      code, client_id: 'client-1', user_id: 'user-a', redirect_uri: CALLBACK, scope: 'openid profile',
      nonce: 'nonce-123', code_challenge: CHALLENGE, code_challenge_method: 'S256',
    }))
    expect(fakeDb.collection('userConsents').docs).toEqual([
      expect.objectContaining({ user_id: 'user-a', client_id: 'client-1', scope: 'openid profile', revoked_at: null }),
    ])
    expect(logger.info).toHaveBeenCalledWith('consent decision', { event: 'sso_consent_decision', client_id: 'client-1', decision: 'approve', outcome: 'ok' })
    for (const [, fields] of [...logger.info.mock.calls, ...logger.warn.mock.calls]) {
      const text = JSON.stringify(fields || {})
      expect(text).not.toContain('nonce-123')
      expect(text).not.toContain('state-xyz')
      expect(text).not.toContain(code)
    }

    const tokenRes = await call(token, {
      method: 'POST',
      headers: {},
      body: { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: 'client-1', code_verifier: VERIFIER },
    })
    expect(tokenRes.statusCode).toBe(200)
    expect(generateIdToken).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-a', clientId: 'client-1', nonce: 'nonce-123' }))
    expect(tokenRes.body.id_token).toBe('id-token:{"nonce":"nonce-123"}')
  })

  test('single use: a second decision answers 409 request_used', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    expect((await decision(id, 'approve')).statusCode).toBe(200)
    const again = await decision(id, 'approve')
    expect(again.statusCode).toBe(409)
    expect(again.body).toEqual({ error: 'request_used' })
    expect((await view(id)).statusCode).toBe(409)
    expect(fakeDb.collection('authorizationCodes').docs).toHaveLength(1)
  })

  test('user-bound: another user gets 403 wrong_user on read and decision, and nothing is consumed', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    signedIn(USER_B)
    expect((await view(id)).body).toEqual({ error: 'wrong_user' })
    const res = await decision(id, 'approve')
    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'wrong_user' })
    signedIn(USER_A)
    expect((await decision(id, 'approve')).statusCode).toBe(200)
  })

  test('401 login_required without a session, 404 for an unknown id, 400 for a bad decision', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    expect((await decision(id, 'maybe')).body).toEqual({ error: 'invalid_request' })
    signedIn(null)
    expect((await view(id)).statusCode).toBe(401)
    expect((await decision(id, 'approve')).body).toEqual({ error: 'login_required' })
    signedIn(USER_A)
    const unknown = await view('A'.repeat(43))
    expect(unknown.statusCode).toBe(404)
    expect(unknown.body).toEqual({ error: 'request_not_found' })
  })

  test('a client suspended after authorize: approve fails re-validation with unauthorized_client', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    fakeDb.collection('oauthClients').docs[0].status = 'suspended'
    const res = await decision(id, 'approve')
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: 'unauthorized_client' })
    expect(fakeDb.collection('authorizationCodes').docs).toHaveLength(0)
    expect(fakeDb.collection('userConsents').docs).toHaveLength(0)
  })

  test('a scope removed from the client after authorize: approve answers invalid_scope', async () => {
    const id = new URL((await startFlow()).redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    fakeDb.collection('oauthClients').docs[0].allowed_scopes = ['openid']
    const res = await decision(id, 'approve')
    expect(res.body).toEqual({ error: 'invalid_scope' })
    expect(fakeDb.collection('userConsents').docs).toHaveLength(0)
  })
})
