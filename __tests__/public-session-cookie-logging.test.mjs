import { jest } from '@jest/globals'

const info = jest.fn()
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info, warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }))
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => { throw new Error('no db in this test') } }))

const { setPublicSessionCookie } = await import('../lib/publicSessions.mjs')

describe('public session cookie logging', () => {
  const originalEnv = process.env
  afterEach(() => { process.env = originalEnv })

  test.each(['development', 'production'])('never passes the token to the logger (%s)', (nodeEnv) => {
    process.env = { ...originalEnv, NODE_ENV: nodeEnv }
    const token = 'a'.repeat(64)
    const res = { headers: {}, setHeader(n, v) { this.headers[n] = v } }
    setPublicSessionCookie(res, token)
    expect(res.headers['Set-Cookie'][0]).toContain(token)
    expect(info).toHaveBeenCalled()
    for (const call of info.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(token)
      expect(JSON.stringify(call)).not.toContain('public-session=')
    }
    const fields = info.mock.calls.at(-1)[1]
    expect(fields).toMatchObject({ event: 'sso_session_cookie_set' })
    expect(fields).not.toHaveProperty('cookiePreview')
  })
})
