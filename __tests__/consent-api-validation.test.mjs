import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

let fakeDb
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
const getAuthenticatedUser = jest.fn()

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger, logSecurityEvent: jest.fn() }))
jest.unstable_mockModule('../lib/unifiedAuth.mjs', () => ({ getAuthenticatedUser }))

const { default: handler } = await import('../pages/api/oauth/consent.js')

function post(body) {
  return { method: 'POST', headers: { origin: 'http://localhost:5500' }, body }
}

beforeEach(() => {
  jest.clearAllMocks()
  fakeDb = new FakeDb()
  getAuthenticatedUser.mockResolvedValue({ user: { id: 'user-a', email: 'a@example.test' }, userType: 'public' })
  fakeDb.collection('oauthClients').docs.push(
    { client_id: 'client-1', name: 'App One', status: 'active', redirect_uris: ['https://app.example.test/cb'], allowed_scopes: ['openid', 'profile', 'manage_permissions'] },
    { client_id: 'client-off', name: 'Suspended', status: 'suspended', redirect_uris: ['https://off.example.test/cb'], allowed_scopes: ['openid', 'profile'] },
  )
})

const consents = () => fakeDb.collection('userConsents').docs

describe('POST /api/oauth/consent refuses what the client may not get', () => {
  test('unknown client: 400 invalid_client, nothing stored, rejection logged without values', async () => {
    const res = createResponse()
    await handler(post({ client_id: 'made-up', scope: 'openid profile', approved: true }), res)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: 'invalid_client' })
    expect(consents()).toHaveLength(0)
    expect(logger.warn).toHaveBeenCalledWith('consent write rejected', { event: 'sso_consent_write_rejected', reason: 'invalid_client' })
  })

  test('inactive client: 400 invalid_client', async () => {
    const res = createResponse()
    await handler(post({ client_id: 'client-off', scope: 'openid', approved: true }), res)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: 'invalid_client' })
    expect(consents()).toHaveLength(0)
  })

  test('a scope the client may not request: 400 invalid_scope', async () => {
    const res = createResponse()
    await handler(post({ client_id: 'client-1', scope: 'openid email', approved: true }), res)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: 'invalid_scope' })
    expect(consents()).toHaveLength(0)
  })

  test('a machine-only or unknown scope is refused even when listed on the client', async () => {
    for (const scope of ['openid manage_permissions', 'openid admin:everything']) {
      const res = createResponse()
      await handler(post({ client_id: 'client-1', scope, approved: true }), res)
      expect(res.statusCode).toBe(400)
      expect(res.body).toEqual({ error: 'invalid_scope' })
    }
    expect(consents()).toHaveLength(0)
  })

  test('an allowed scope is stored as the validated final scope for the real client id', async () => {
    const res = createResponse()
    await handler(post({ client_id: 'client-1', scope: 'profile', approved: true }), res)
    expect(res.statusCode).toBe(200)
    expect(consents()).toEqual([expect.objectContaining({ user_id: 'user-a', client_id: 'client-1', scope: 'openid profile', revoked_at: null })])
  })

  test('a denial stores nothing and still answers 200', async () => {
    const res = createResponse()
    await handler(post({ client_id: 'made-up', scope: 'x', approved: false }), res)
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({ success: true, denied: true })
    expect(consents()).toHaveLength(0)
  })

  test('401 without a session', async () => {
    getAuthenticatedUser.mockResolvedValue(null)
    const res = createResponse()
    await handler(post({ client_id: 'client-1', scope: 'openid', approved: true }), res)
    expect(res.statusCode).toBe(401)
  })
})
