import { jest } from '@jest/globals'

// An expired or revoked token verifies to null; the app must hear 401 (sign in again), not 500.
jest.unstable_mockModule('../lib/oauth/tokens.mjs', () => ({ verifyAccessToken: async () => null }))
const { default: handler } = await import('../pages/api/oauth/userinfo.js')

test('userinfo answers 401 invalid_token for an expired or revoked token', async () => {
  const res = { setHeader() {}, status(code) { this.code = code; return this }, json(body) { this.body = body; return this }, end() {} }
  await handler({ method: 'GET', headers: { authorization: 'Bearer expired' } }, res)
  expect(res.code).toBe(401)
  expect(res.body.error).toBe('invalid_token')
})
