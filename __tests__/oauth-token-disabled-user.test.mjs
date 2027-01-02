import { jest } from '@jest/globals'
import { createResponse } from './helpers/fakeDb.mjs'

const findUserByUUID = jest.fn()
const validateAndConsumeCode = jest.fn()
const verifyRefreshToken = jest.fn()
const generateAccessToken = jest.fn(async () => ({ token: 'access', jti: 'j1' }))
const generateIdToken = jest.fn(async () => ({ token: 'id' }))
const generateRefreshToken = jest.fn(async () => ({ token: 'refresh' }))
const rotateRefreshToken = jest.fn(async () => ({ token: 'refresh2' }))
const revokeRefreshToken = jest.fn()
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }

jest.unstable_mockModule('../lib/oauth/userLookup.mjs', () => ({ findUserByUUID }))
jest.unstable_mockModule('../lib/oauth/codes.mjs', () => ({ validateAndConsumeCode }))
jest.unstable_mockModule('../lib/oauth/tokens.mjs', () => ({
  generateAccessToken, generateIdToken, generateRefreshToken, verifyRefreshToken, rotateRefreshToken, revokeRefreshToken,
}))
jest.unstable_mockModule('../lib/oauth/clients.mjs', () => ({
  getClient: async () => ({ client_id: 'c1', status: 'active', token_endpoint_auth_method: 'client_secret_post' }),
  verifyClient: async () => ({ client_id: 'c1' }),
}))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ apiRateLimiter: jest.fn() }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger }))

const { default: handler } = await import('../pages/api/oauth/token.js')

const REFUSED = { error: 'invalid_grant', error_description: 'The authorization grant is no longer valid' }

function codeRequest() {
  return { method: 'POST', headers: {}, body: { grant_type: 'authorization_code', code: 'abcdefgh123', redirect_uri: 'https://app.example/cb', client_id: 'c1', client_secret: 's' } }
}
function refreshRequest() {
  return { method: 'POST', headers: {}, body: { grant_type: 'refresh_token', refresh_token: 'r1', client_id: 'c1', client_secret: 's' } }
}

beforeEach(() => {
  jest.clearAllMocks()
  validateAndConsumeCode.mockResolvedValue({ user_id: 'u1', scope: 'openid offline_access', nonce: 'n' })
  verifyRefreshToken.mockResolvedValue({ user_id: 'u1', client_id: 'c1', scope: 'openid offline_access' })
})

describe('token endpoint refuses unusable subjects', () => {
  test('refresh grant answers invalid_grant for a disabled user', async () => {
    findUserByUUID.mockResolvedValue({ id: 'u1', status: 'disabled' })
    const res = createResponse()
    await handler(refreshRequest(), res)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual(REFUSED)
    expect(generateAccessToken).not.toHaveBeenCalled()
    expect(rotateRefreshToken).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith('grant refused', expect.objectContaining({ event: 'sso_grant_refused_user_state', grantType: 'refresh_token', reason: 'disabled' }))
    expect(revokeRefreshToken).toHaveBeenCalledWith('r1', { clientId: 'c1', reason: 'account_unavailable' })
  })

  test('authorization_code grant answers invalid_grant for a disabled user', async () => {
    findUserByUUID.mockResolvedValue({ id: 'u1', status: 'disabled' })
    const res = createResponse()
    await handler(codeRequest(), res)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual(REFUSED)
    expect(generateAccessToken).not.toHaveBeenCalled()
  })

  test('missing user answers invalid_grant', async () => {
    findUserByUUID.mockResolvedValue(null)
    const res = createResponse()
    await handler(codeRequest(), res)
    expect(res.body).toEqual(REFUSED)
    expect(logger.warn).toHaveBeenCalledWith('grant refused', expect.objectContaining({ reason: 'missing' }))
  })

  test('a user without status still gets tokens', async () => {
    findUserByUUID.mockResolvedValue({ id: 'u1', status: null })
    const res = createResponse()
    await handler(refreshRequest(), res)
    expect(res.statusCode).toBe(200)
    expect(res.body.access_token).toBe('access')
  })
})
