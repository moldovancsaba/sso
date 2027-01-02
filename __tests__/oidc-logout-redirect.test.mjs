import { jest } from '@jest/globals'
import { createResponse } from './helpers/fakeDb.mjs'

const evaluateLogoutRedirect = jest.fn()
const getPublicSessionFromRequest = jest.fn(async () => null)
jest.unstable_mockModule('../lib/redirectPolicy.mjs', () => ({ evaluateLogoutRedirect }))
jest.unstable_mockModule('../lib/publicSessions.mjs', () => ({
  getPublicSessionFromRequest,
  revokePublicSession: jest.fn(),
  clearPublicSessionCookie: (res) => res.setHeader('Set-Cookie', 'public-session=; Max-Age=0'),
}))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const { default: handler } = await import('../pages/api/oauth/logout.js')
const get = (query) => ({ method: 'GET', headers: {}, query })

beforeEach(() => jest.clearAllMocks())

describe('GET /api/oauth/logout', () => {
  test('missing client_id: refused target goes to /', async () => {
    evaluateLogoutRedirect.mockResolvedValue({ allowed: false, target: '/' })
    const res = createResponse()
    await handler(get({ post_logout_redirect_uri: 'https://example.org' }), res)
    expect(evaluateLogoutRedirect).toHaveBeenCalledWith('https://example.org', null)
    expect(res.redirectUrl).toBe('/')
  })

  test('unknown client_id: /', async () => {
    evaluateLogoutRedirect.mockResolvedValue({ allowed: false, target: '/' })
    const res = createResponse()
    await handler(get({ post_logout_redirect_uri: 'https://example.org', client_id: 'nope' }), res)
    expect(res.redirectUrl).toBe('/')
  })

  test('exact match: follows the registered URI and adds state', async () => {
    evaluateLogoutRedirect.mockResolvedValue({ allowed: true, target: 'https://camera.example.test/bye' })
    const res = createResponse()
    await handler(get({ post_logout_redirect_uri: 'https://camera.example.test/bye', client_id: 'cam', state: 's 1' }), res)
    expect(res.redirectUrl).toBe('https://camera.example.test/bye?state=s+1')
  })

  test('a thrown error never redirects to the parameter', async () => {
    getPublicSessionFromRequest.mockRejectedValueOnce(new Error('db down'))
    const res = createResponse()
    await handler(get({ post_logout_redirect_uri: 'https://evil.example', client_id: 'cam' }), res)
    expect(res.redirectUrl).toBe('/')
    expect(res.headers['Set-Cookie']).toContain('Max-Age=0')
  })
})
