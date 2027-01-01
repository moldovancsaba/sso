import { jest } from '@jest/globals'
import bcrypt from 'bcryptjs'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// The whole sign-in with a PIN, against the real routes: password, e-mailed PIN, session.
const fakeDb = new FakeDb()
const sendEmail = jest.fn()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: async () => {} }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logRateLimitExceeded: jest.fn(),
}))

const { default: login } = await import('../pages/api/public/login.js')
const { default: verifyPin } = await import('../pages/api/public/verify-pin.js')
const { default: resendPin } = await import('../pages/api/public/resend-pin.js')

const email = 'jamie@example.test'
const password = ['correct', 'horse', 'battery'].join('-')
const passwordHash = await bcrypt.hash(password, 4)

const post = async (handler, body) => {
  const res = createResponse()
  await handler({ method: 'POST', headers: {}, socket: {}, body: { email, ...body } }, res)
  return res
}
const signIn = () => post(login, { password })
const enter = (pin) => post(verifyPin, { pin })
const resend = (given = password) => post(resendPin, { password: given })
const mailedPin = () => sendEmail.mock.calls.at(-1)[0].text.match(/^\d{6}$/m)[0]
const wrong = (pin) => (pin === '111111' ? '222222' : '111111')
const user = () => fakeDb.collection('publicUsers').docs[0]
const sessions = () => fakeDb.collection('publicSessions').docs

beforeEach(async () => {
  fakeDb.collections.clear()
  sendEmail.mockReset().mockResolvedValue({ success: true })
  // The 10th finished sign-in always asks for a PIN. No `id`: an old account gets one on the way.
  await fakeDb.collection('publicUsers').insertOne({ _id: 'mongo-id', email, passwordHash, loginCount: 9 })
})

test('password, PIN, session: the e-mailed PIN finishes the sign-in, once', async () => {
  const first = await signIn()
  expect(first.body).toMatchObject({ success: false, requiresPin: true })
  expect(sessions()).toHaveLength(0)
  expect(user().loginCount).toBe(9)

  const pin = mailedPin()
  expect((await enter(pin)).statusCode).toBe(200)
  expect(sessions()).toHaveLength(1)
  expect(sessions()[0].userId).toBe(user().id)
  expect(user().loginCount).toBe(10)

  expect((await enter(pin)).statusCode).toBe(401)
  expect((await signIn()).body.success).toBe(true)
  expect(user().loginCount).toBe(11)
})

test('signing in again while a PIN is pending asks for the same PIN and sends no second e-mail', async () => {
  await signIn()
  const pin = mailedPin()
  for (let i = 0; i < 4; i++) expect((await signIn()).body.requiresPin).toBe(true)
  expect(sendEmail).toHaveBeenCalledTimes(1)
  expect(sessions()).toHaveLength(0)
  expect((await enter(pin)).statusCode).toBe(200)
})

test('a PIN stays required after it has expired, also where it was asked for by chance', async () => {
  user().loginCount = 5
  const random = jest.spyOn(Math, 'random').mockReturnValue(0)
  await signIn()
  random.mockReturnValue(0.99)
  const old = mailedPin()
  fakeDb.collection('loginPins').docs[0].expiresAt = '2020-01-01T00:00:00.000Z'
  expect((await enter(old)).body.message).toBe('The code has expired. Send a new code.')
  expect((await signIn()).body.requiresPin).toBe(true)
  expect(sendEmail).toHaveBeenCalledTimes(2)
  expect((await enter(mailedPin())).statusCode).toBe(200)
  random.mockRestore()
})

test('three wrong codes lock the PIN; a new one works', async () => {
  await signIn()
  const pin = mailedPin()
  expect((await enter(wrong(pin))).body).toMatchObject({ attemptsLeft: 2, message: 'Wrong code. 2 attempts left.' })
  expect((await enter(wrong(pin))).body.message).toBe('Wrong code. 1 attempt left.')
  expect((await enter(wrong(pin))).body.message).toBe('Too many attempts. Send a new code.')
  expect((await enter(pin)).statusCode).toBe(401)
  expect(sessions()).toHaveLength(0)
  expect((await resend()).statusCode).toBe(200)
  expect((await enter(mailedPin())).statusCode).toBe(200)
})

test('a new code replaces the old one, needs the password, and is limited', async () => {
  user().id = 'u1'
  expect((await resend()).statusCode).toBe(409) // nothing was asked for
  await signIn()
  const old = mailedPin()
  expect((await resend('wrong-password')).statusCode).toBe(401)
  expect((await resend()).statusCode).toBe(200)
  if (mailedPin() !== old) expect((await enter(old)).statusCode).toBe(401)
  for (let i = 0; i < 3; i++) expect((await resend()).statusCode).toBe(200)
  const sixth = await resend()
  expect(sixth.statusCode).toBe(429)
  expect(sixth.body.message).toBe('We sent several codes already. Please try again in 15 minutes.')
  expect((await enter(mailedPin())).statusCode).toBe(200) // the last code still works
})

test('no e-mail, no dead PIN: the person is told and can try again', async () => {
  sendEmail.mockRejectedValueOnce(new Error('smtp down'))
  const failed = await signIn()
  expect(failed.statusCode).toBe(503)
  expect(failed.body.error).toBe('email_failed')
  expect((await signIn()).body.requiresPin).toBe(true)
  expect((await enter(mailedPin())).statusCode).toBe(200)
})

test('with PIN verification switched off nobody is asked, a pending PIN included', async () => {
  await signIn()
  await fakeDb.collection('systemSettings').insertOne({ _id: 'system', pin_verification_enabled: false })
  expect((await signIn()).body.success).toBe(true)
})

test('two requests with the same PIN give one session, and the database does not hold the PIN', async () => {
  await signIn()
  const pin = mailedPin()
  expect(JSON.stringify(fakeDb.collection('loginPins').docs)).not.toContain(pin)
  const codes = (await Promise.all([enter(pin), enter(pin)])).map((res) => res.statusCode).sort()
  expect(codes).toEqual([200, 401])
  expect(sessions()).toHaveLength(1)
})
