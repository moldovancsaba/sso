import { jest } from '@jest/globals'
import { createResponse } from './helpers/fakeDb.mjs'

const generateAccessToken = jest.fn(async () => ({ token: 'access', jti: 'j1' }))
const verifyClient = jest.fn(async (id, secret) => (id === 'editor-1' && secret === 's3cret' ? { client_id: id } : null))
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }

jest.unstable_mockModule('../lib/oauth/userLookup.mjs', () => ({ findUserByUUID: jest.fn() }))
jest.unstable_mockModule('../lib/oauth/codes.mjs', () => ({ validateAndConsumeCode: jest.fn() }))
jest.unstable_mockModule('../lib/oauth/tokens.mjs', () => ({
  generateAccessToken, generateIdToken: jest.fn(), generateRefreshToken: jest.fn(), verifyRefreshToken: jest.fn(), rotateRefreshToken: jest.fn(), revokeRefreshToken: jest.fn(),
}))
jest.unstable_mockModule('../lib/oauth/clients.mjs', () => ({
  getClient: async (id) => (id === 'editor-1' ? { client_id: id, status: 'active', grant_types: ['client_credentials'], allowed_scopes: ['classscout:content.edit'] } : null),
  verifyClient,
}))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ apiRateLimiter: jest.fn() }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger }))

const { default: handler } = await import('../pages/api/oauth/token.js')
const { validateScopes } = await import('../lib/oauth/scopes.mjs')

const basic = (pair) => `Basic ${Buffer.from(pair).toString('base64')}`
async function ask({ authorization, body = {} }) {
  const res = createResponse()
  await handler({ method: 'POST', headers: authorization ? { authorization } : {}, body: { grant_type: 'client_credentials', scope: 'classscout:content.edit', ...body } }, res)
  return res
}

beforeEach(() => jest.clearAllMocks())

describe('client_credentials with HTTP Basic client authentication', () => {
  test('issues a token for ClassScout alone, for either method', async () => {
    for (const request of [{ authorization: basic('editor-1:s3cret') }, { body: { client_id: 'editor-1', client_secret: 's3cret' } }]) {
      const res = await ask(request)
      expect(res.statusCode).toBe(200)
      expect(res.body.scope).toBe('classscout:content.edit')
      expect(generateAccessToken).toHaveBeenLastCalledWith({ userId: null, clientId: 'editor-1', scope: 'classscout:content.edit', audience: 'classscout' })
    }
  })

  test.each([
    ['a wrong secret', { authorization: basic('editor-1:wrong') }, 401, 'invalid_client'],
    ['an unknown client', { authorization: basic('nobody:s3cret') }, 401, 'invalid_client'],
    ['two methods at once', { authorization: basic('editor-1:s3cret'), body: { client_id: 'editor-1', client_secret: 's3cret' } }, 400, 'invalid_request'],
    ['another client id in the body', { authorization: basic('editor-1:s3cret'), body: { client_id: 'other' } }, 400, 'invalid_request'],
    ['a header with no secret part', { authorization: basic('editor-1') }, 400, 'invalid_request'],
    ['an empty secret', { authorization: basic('editor-1:') }, 400, 'invalid_request'],
    ['broken percent-encoding', { authorization: basic('editor-1:%zz') }, 400, 'invalid_request'],
    ['a bearer header and no body credentials', { authorization: 'Bearer abc' }, 400, 'invalid_request'],
    ['a scope the client does not hold', { authorization: basic('editor-1:s3cret'), body: { scope: 'management:staff' } }, 400, 'invalid_scope'],
  ])('refuses %s', async (_name, request, status, error) => {
    const res = await ask(request)
    expect(res.statusCode).toBe(status)
    expect(res.body.error).toBe(error)
    expect(generateAccessToken).not.toHaveBeenCalled()
  })

  test.each(['classscout:content.edit', 'management:content.edit'])('%s is never granted to a person signing in', (scope) => {
    expect(validateScopes(`openid ${scope}`).invalid).toEqual([scope])
  })

  test('no log line carries the secret', async () => {
    await ask({ authorization: basic('editor-1:s3cret') })
    await ask({ authorization: basic('editor-1:wrong') })
    expect(JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls])).not.toMatch(/s3cret|wrong/)
  })
})
