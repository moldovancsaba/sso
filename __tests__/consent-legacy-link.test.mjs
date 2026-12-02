import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

let fakeDb
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger, logSecurityEvent: jest.fn() }))
jest.unstable_mockModule('../lib/unifiedAuth.mjs', () => ({ getAuthenticatedUser: jest.fn(async () => null) }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ apiRateLimiter: jest.fn() }))

const { consentPageServerProps, LEGACY_BLOB_MAX_BYTES } = await import('../lib/oauth/consentPage.mjs')
const { default: authorize } = await import('../pages/api/oauth/authorize.js')
const { generateRequestId } = await import('../lib/oauth/authorizationRequests.mjs')

const blob = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')

function ctx(query) {
  return { query, res: { statusCode: 200 } }
}

const OLD_REQUEST = {
  response_type: 'code',
  client_id: 'client-1',
  redirect_uri: 'https://app.example.test/callback',
  scope: 'openid profile',
  state: 'state-1',
  nonce: 'nonce-1',
  code_challenge: 'challenge-1',
  code_challenge_method: 'S256',
  client_name: '<img src=x onerror=alert(1)> Messmass',
  client_logo: 'javascript:alert(1)',
  client_homepage: 'https://evil.example.test',
  prompt: 'none',
}

beforeEach(() => {
  jest.clearAllMocks()
  fakeDb = new FakeDb()
  fakeDb.collection('oauthClients').docs.push({
    client_id: 'client-1', name: 'App One', status: 'active', redirect_uris: ['https://app.example.test/callback'], allowed_scopes: ['openid', 'profile'],
  })
})

describe('old ?request= consent links restart through authorize', () => {
  test('302 to /api/oauth/authorize with only the OAuth parameters; nothing is rendered', async () => {
    const context = ctx({ request: blob(OLD_REQUEST) })
    const result = await consentPageServerProps(context)
    expect(result.props).toBeUndefined()
    expect(result.redirect.statusCode).toBe(302)
    const url = new URL(result.redirect.destination, 'https://sso.example.test')
    expect(url.pathname).toBe('/api/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code', client_id: 'client-1', redirect_uri: 'https://app.example.test/callback', scope: 'openid profile',
      state: 'state-1', nonce: 'nonce-1', code_challenge: 'challenge-1', code_challenge_method: 'S256',
    })
    expect(result.redirect.destination).not.toMatch(/client_name|client_logo|client_homepage|prompt|evil|onerror/)
    expect(logger.info).toHaveBeenCalledWith('legacy consent link', { event: 'sso_consent_legacy_restart', client_id_present: true, outcome: 'restart' })
  })

  test('a javascript: redirect_uri in the blob restarts and authorize answers 400 invalid_request as JSON', async () => {
    const result = await consentPageServerProps(ctx({ request: blob({ ...OLD_REQUEST, redirect_uri: 'javascript:alert(document.domain)' }) }))
    const url = new URL(result.redirect.destination, 'https://sso.example.test')
    const res = createResponse()
    await authorize({ method: 'GET', headers: {}, query: Object.fromEntries(url.searchParams) }, res)
    expect(res.statusCode).toBe(400)
    expect(res.redirectUrl).toBeNull()
    expect(res.body).toEqual(expect.objectContaining({ error: 'invalid_request' }))
  })

  test('an oversized blob gives the 400 "not valid" page', async () => {
    const big = blob({ ...OLD_REQUEST, state: 'x'.repeat(LEGACY_BLOB_MAX_BYTES) })
    const context = ctx({ request: big })
    const result = await consentPageServerProps(context)
    expect(context.res.statusCode).toBe(400)
    expect(result).toEqual({ props: { requestId: null, invalidLink: true } })
  })

  test('malformed blobs give the 400 page', async () => {
    for (const request of ['%%%', Buffer.from('not json').toString('base64url'), blob(['array']), blob({ scope: 'openid' })]) {
      const context = ctx({ request })
      const result = await consentPageServerProps(context)
      expect(context.res.statusCode).toBe(400)
      expect(result.props.invalidLink).toBe(true)
    }
    expect(logger.info).toHaveBeenCalledWith('legacy consent link', { event: 'sso_consent_legacy_restart', client_id_present: false, outcome: 'invalid' })
  })

  test('request_id renders the page; a malformed id or no parameter gives the 400 page', async () => {
    const id = generateRequestId()
    expect(await consentPageServerProps(ctx({ request_id: id }))).toEqual({ props: { requestId: id, invalidLink: false } })
    for (const query of [{ request_id: 'short' }, {}, { request_id: 'x', request: blob(OLD_REQUEST) }]) {
      const context = ctx(query)
      const result = await consentPageServerProps(context)
      expect(context.res.statusCode).toBe(400)
      expect(result.props.invalidLink).toBe(true)
    }
  })
})
