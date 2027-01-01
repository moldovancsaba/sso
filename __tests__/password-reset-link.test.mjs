import { jest } from '@jest/globals'
import bcrypt from 'bcryptjs'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

process.env.SSO_ADMIN_MAGIC_SECRET = 'unit-test-reset-secret'
process.env.SSO_BASE_URL = 'https://sso.example.test'

const fakeDb = new FakeDb()
const sendEmail = jest.fn()
const isMailServiceUp = jest.fn()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail, isMailServiceUp }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: async () => {} }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logSecurityEvent: jest.fn(), logSessionCreated: jest.fn(), logSessionRevoked: jest.fn(), logRateLimitExceeded: jest.fn(),
}))

const { default: forgot } = await import('../pages/api/public/forgot-password.js')
const { default: reset } = await import('../pages/api/public/reset-password.js')
const { default: change } = await import('../pages/api/public/change-password.js')
const { createPublicSession } = await import('../lib/publicSessions.mjs')

const OLD = ['old', 'pass', 'word'].join('-')
const NEW = ['new', 'pass', 'word'].join('-')
const post = async (handler, body, headers = {}) => {
  const res = createResponse()
  await handler({ method: 'POST', headers, socket: {}, body }, res)
  return res
}
const col = (name) => fakeDb.collection(name)
const user = (id) => col('publicUsers').docs.find((doc) => doc.id === id)
const mailedLink = () => new URL(sendEmail.mock.calls.at(-1)[0].text.match(/https:\S+/)[0])
const live = (userId) => col('publicSessions').docs.filter((s) => s.userId === userId && s.expiresAt > new Date().toISOString())

beforeEach(async () => {
  fakeDb.collections.clear()
  sendEmail.mockReset().mockResolvedValue({ success: true })
  isMailServiceUp.mockReset().mockResolvedValue(true)
  const passwordHash = await bcrypt.hash(OLD, 4)
  await col('publicUsers').insertOne({ id: 'u1', email: 'ann@example.test', passwordHash })
  await col('publicUsers').insertOne({ id: 'u2', email: 'social@example.test', socialProviders: { google: { id: 'g' } } })
  await col('publicUsers').insertOne({ id: 'u3', email: 'off@example.test', passwordHash, status: 'disabled' })
  await col('refreshTokens').insertOne({ token: 'r1', user_id: 'u1', client_id: 'app', revoked_at: null })
  await col('refreshTokens').insertOne({ token: 'r2', user_id: 'u2', client_id: 'app', revoked_at: null })
})

test('the old password works until the link is used; using it signs out everywhere', async () => {
  await createPublicSession('u1')
  await createPublicSession('u1')
  await createPublicSession('u2')
  const asked = await post(forgot, { email: 'Ann@example.test', oauth_request: 'abc' })
  expect(asked.statusCode).toBe(200)
  expect(await bcrypt.compare(OLD, user('u1').passwordHash)).toBe(true)

  const link = mailedLink()
  expect(link.pathname).toBe('/reset-password')
  expect(link.searchParams.get('oauth_request')).toBe('abc')
  const token = link.searchParams.get('token')

  expect((await post(reset, { token, newPassword: 'short' })).body.error).toBe('weak_password')
  const done = await post(reset, { token, newPassword: NEW })
  expect(done.body).toEqual({ success: true, sessionsRevoked: 2 })
  expect(await bcrypt.compare(NEW, user('u1').passwordHash)).toBe(true)
  expect(live('u1')).toHaveLength(0)
  expect(live('u2')).toHaveLength(1)
  expect(col('refreshTokens').docs.map((t) => Boolean(t.revoked_at))).toEqual([true, false])

  const again = await post(reset, { token, newPassword: NEW })
  expect([again.statusCode, again.body.error]).toEqual([400, 'invalid_or_expired'])
})

test('an expired, changed or missing token is refused', async () => {
  await post(forgot, { email: 'ann@example.test' })
  const token = mailedLink().searchParams.get('token')
  col('passwordResetTokens').docs[0].expTs = new Date(0)
  for (const bad of [token, `${token}x`, 'nonsense', undefined, { $ne: null }]) {
    expect((await post(reset, { token: bad, newPassword: NEW })).body.error).toBe('invalid_or_expired')
  }
})

test('the answer is the same for known, unknown and disabled addresses, mail service up or down', async () => {
  const ask = async (email) => {
    const { statusCode, body } = await post(forgot, { email })
    return { statusCode, body }
  }
  const all = ['ann@example.test', 'nobody@example.test', 'off@example.test']
  const up = await Promise.all(all.map(ask))
  expect(up[0].statusCode).toBe(200)
  expect(up[1]).toEqual(up[0])
  expect(up[2]).toEqual(up[0])
  expect(sendEmail).toHaveBeenCalledTimes(1)

  sendEmail.mockRejectedValue(new Error('smtp down'))
  isMailServiceUp.mockResolvedValue(false)
  const down = await Promise.all(all.map(ask))
  expect(down[0].statusCode).toBe(503)
  expect(down[1]).toEqual(down[0])
  expect(down[2]).toEqual(down[0])
})

test('an account without a password can set its first one', async () => {
  await post(forgot, { email: 'social@example.test' })
  const token = mailedLink().searchParams.get('token')
  expect((await post(reset, { token, newPassword: NEW })).statusCode).toBe(200)
  expect(await bcrypt.compare(NEW, user('u2').passwordHash)).toBe(true)
})

test('changing the password keeps this session and ends the others, apps and open links', async () => {
  const mine = await createPublicSession('u1')
  await createPublicSession('u1')
  await post(forgot, { email: 'ann@example.test' })
  const token = mailedLink().searchParams.get('token')
  const headers = { cookie: `public-session=${mine}`, origin: 'http://localhost:3000' }

  const res = await post(change, { currentPassword: OLD, newPassword: NEW }, headers)
  expect(res.body).toEqual({ success: true, message: 'Password changed. Other devices were signed out.' })
  expect(live('u1')).toHaveLength(1)
  expect(col('refreshTokens').docs[0].revoked_at).toBeTruthy()
  expect((await post(reset, { token, newPassword: OLD })).body.error).toBe('invalid_or_expired')
  expect((await post(change, { currentPassword: NEW, newPassword: OLD }, headers)).statusCode).toBe(200) // still signed in
})

test('changing a password that was never set is explained', async () => {
  const mine = await createPublicSession('u2')
  const res = await post(change, { currentPassword: 'anything', newPassword: NEW }, {
    cookie: `public-session=${mine}`, origin: 'http://localhost:3000',
  })
  expect([res.statusCode, res.body.error]).toEqual([409, 'password_not_set'])
})
