import { jest } from '@jest/globals'
import bcrypt from 'bcryptjs'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// The admin password sign-in follows the same PIN rule as the public one.
const fakeDb = new FakeDb()
const sendEmail = jest.fn()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: async () => {} }))

const { default: login } = await import('../pages/api/admin/login.js')
const { default: verifyPin } = await import('../pages/api/admin/verify-pin.js')

process.env.SSO_CSRF_SECRET = 'made-up-for-this-test'
const email = 'admin@example.test'
const password = ['made', 'up', 'words'].join('-')
const post = async (handler, body) => {
  const res = createResponse()
  await handler({ method: 'POST', headers: {}, socket: {}, body: { email, ...body } }, res)
  return res
}

const sessions = () => fakeDb.collection('adminSessions').docs

test('a pending PIN is asked for until it is entered, and only then the sign-in counts', async () => {
  sendEmail.mockResolvedValue({ success: true })
  await fakeDb.collection('users').insertOne({
    _id: 'm', id: 'a1', email, role: 'admin', password: await bcrypt.hash(password, 4), loginCount: 9,
  })
  const user = () => fakeDb.collection('users').docs[0]

  for (let i = 0; i < 3; i++) expect((await post(login, { password })).body.requiresPin).toBe(true)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sessions()).toHaveLength(0)
  expect(user().loginCount).toBe(9)

  const pin = sendEmail.mock.calls[0][0].text.match(/^\d{6}$/m)[0]
  expect((await post(verifyPin, { pin })).statusCode).toBe(200)
  expect(sessions()).toHaveLength(1)
  expect(user().loginCount).toBe(10)
  expect((await post(login, { password })).body.success).toBe(true)
})
