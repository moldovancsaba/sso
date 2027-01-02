import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

process.env.SSO_BASE_URL = 'https://sso.example.test'
delete process.env.SSO_REDIRECT_POLICY

let fakeDb
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
const getAuthenticatedUser = jest.fn(async () => ({ user: { id: 'user-a', name: 'Ada' }, userType: 'public' }))

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger, logSecurityEvent: jest.fn() }))
jest.unstable_mockModule('../lib/unifiedAuth.mjs', () => ({ getAuthenticatedUser }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ apiRateLimiter: jest.fn() }))

const { default: authorize } = await import('../pages/api/oauth/authorize.js')
const { default: decide } = await import('../pages/api/oauth/authorization-requests/[id]/decision.js')
const { generateRequestId } = await import('../lib/oauth/authorizationRequests.mjs')
const { __resetRedirectPolicyCacheForTests } = await import('../lib/redirectPolicy.mjs')

const CALLBACK = 'https://app.example.test/callback'

async function call(handler, req) {
  const res = createResponse()
  await handler(req, res)
  return res
}

const deny = (id) => call(decide, { method: 'POST', headers: { origin: 'http://localhost:5500' }, query: { id }, body: { decision: 'deny' } })

function forge(overrides) {
  const id = generateRequestId()
  const now = Date.now()
  fakeDb.collection('authorizationRequests').docs.push({
    id, user_id: 'user-a', client_id: 'client-1', redirect_uri: CALLBACK, scope: 'openid', state: 's',
    nonce: null, code_challenge: null, code_challenge_method: null,
    created_at: new Date(now), expires_at: new Date(now + 600_000), consumed_at: null, decision: null,
    ...overrides,
  })
  return id
}

beforeEach(() => {
  jest.clearAllMocks()
  __resetRedirectPolicyCacheForTests()
  fakeDb = new FakeDb()
  fakeDb.collection('oauthClients').docs.push({
    client_id: 'client-1', name: 'App One', status: 'active', redirect_uris: [CALLBACK], allowed_scopes: ['openid', 'profile'],
  })
})

describe('deny returns only the registered redirect_uri', () => {
  test('deny after a real authorize: registered URI with error=access_denied and the state', async () => {
    const start = await call(authorize, {
      method: 'GET', headers: {},
      query: { response_type: 'code', client_id: 'client-1', redirect_uri: CALLBACK, scope: 'openid', state: 'state-1' },
    })
    const id = new URL(start.redirectUrl, 'https://sso.example.test').searchParams.get('request_id')
    const res = await deny(id)
    expect(res.statusCode).toBe(200)
    const url = new URL(res.body.redirect_url)
    expect(`${url.origin}${url.pathname}`).toBe(CALLBACK)
    expect(Object.fromEntries(url.searchParams)).toEqual({ error: 'access_denied', state: 'state-1' })
    expect(fakeDb.collection('authorizationCodes').docs).toHaveLength(0)
    expect(fakeDb.collection('userConsents').docs).toHaveLength(0)
    expect(logger.info).toHaveBeenCalledWith('consent decision', { event: 'sso_consent_decision', client_id: 'client-1', decision: 'deny', outcome: 'ok' })
  })

  test('a javascript: redirect_uri never reaches the response', async () => {
    const id = forge({ redirect_uri: 'javascript:alert(document.domain)//' })
    const res = await deny(id)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: 'invalid_request' })
    expect(JSON.stringify(res.body)).not.toMatch(/javascript/i)
    expect(logger.warn).toHaveBeenCalledWith('consent redirect refused', { event: 'sso_consent_redirect_refused', client_id: 'client-1', reason: 'bad_scheme' })
  })

  test('an origin no active client registered is refused too', async () => {
    const id = forge({ redirect_uri: 'https://evil.example.test/steal' })
    const res = await deny(id)
    expect(res.statusCode).toBe(400)
    expect(JSON.stringify(res.body)).not.toContain('evil')
  })

  test('approve on a forged javascript: record is refused before anything is written', async () => {
    const id = forge({ redirect_uri: 'javascript:alert(1)' })
    const res = await call(decide, { method: 'POST', headers: { origin: 'http://localhost:5500' }, query: { id }, body: { decision: 'approve' } })
    expect(res.statusCode).toBe(400)
    expect(JSON.stringify(res.body)).not.toMatch(/javascript/i)
    expect(fakeDb.collection('authorizationCodes').docs).toHaveLength(0)
    expect(fakeDb.collection('userConsents').docs).toHaveLength(0)
  })

  test('the decision endpoint is POST-only and checks the request origin', async () => {
    const id = forge({})
    expect((await call(decide, { method: 'GET', headers: {}, query: { id } })).statusCode).toBe(405)
    const prev = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      const res = await call(decide, { method: 'POST', headers: { origin: 'https://evil.example.test' }, query: { id }, body: { decision: 'deny' } })
      expect(res.statusCode).toBe(403)
    } finally {
      process.env.NODE_ENV = prev
    }
    expect(fakeDb.collection('authorizationRequests').docs[0].consumed_at).toBeNull()
  })
})
