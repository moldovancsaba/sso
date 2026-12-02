import { jest } from '@jest/globals'
import { createResponse } from './helpers/fakeDb.mjs'

const evaluateRedirect = jest.fn()
const applyRateLimiter = jest.fn(async () => {})
jest.unstable_mockModule('../lib/redirectPolicy.mjs', () => ({ evaluateRedirect, legacyPageRule: () => false, MAX_TARGET_LENGTH: 2048 }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter }))
jest.unstable_mockModule('../lib/middleware/rateLimit.mjs', () => ({ apiRateLimiter: jest.fn() }))

const { default: handler } = await import('../pages/api/public/redirect-check.js')
const post = (body) => ({ method: 'POST', headers: {}, body })

beforeEach(() => jest.clearAllMocks())

describe('POST /api/public/redirect-check', () => {
  test('200 allowed', async () => {
    evaluateRedirect.mockResolvedValue({ allowed: true, target: 'https://camera.example.test/after', enforced: true })
    const res = createResponse()
    await handler(post({ target: 'https://camera.example.test/after' }), res)
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({ allowed: true, target: 'https://camera.example.test/after' })
    expect(applyRateLimiter).toHaveBeenCalledTimes(1)
  })

  test('200 refused with the fallback; logout falls back to /', async () => {
    evaluateRedirect.mockResolvedValue({ allowed: false, target: '/', reason: 'bad_scheme', enforced: true })
    const res = createResponse()
    await handler(post({ target: 'javascript:alert(1)', surface: 'logout' }), res)
    expect(res.body).toEqual({ allowed: false, target: '/' })
    expect(evaluateRedirect).toHaveBeenCalledWith('javascript:alert(1)', expect.objectContaining({ fallback: '/', surface: 'logout' }))
  })

  test('400 for missing, non-string or oversized target', async () => {
    for (const body of [{}, { target: 5 }, { target: 'x'.repeat(2049) }]) {
      const res = createResponse()
      await handler(post(body), res)
      expect(res.statusCode).toBe(400)
      expect(res.body).toEqual({ error: 'invalid_request' })
    }
  })

  test('405 for GET', async () => {
    const res = createResponse()
    await handler({ method: 'GET', headers: {} }, res)
    expect(res.statusCode).toBe(405)
  })
})
