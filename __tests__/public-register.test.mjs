import { jest } from '@jest/globals'
import bcrypt from 'bcryptjs'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
const sendEmail = jest.fn(async () => ({ success: true }))
let mailWorks = true
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logSecurityEvent: jest.fn(), logRateLimitExceeded: jest.fn() }))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail, isMailServiceUp: async () => mailWorks }))

const { default: register } = await import('../pages/api/public/register.js')
const { default: login } = await import('../pages/api/public/login.js')
const { default: resendPin } = await import('../pages/api/public/resend-pin.js')
const { default: verifyPin } = await import('../pages/api/public/verify-pin.js')
const { passwordMatches, updatePublicUser } = await import('../lib/publicUsers.mjs')

const PASSWORD = ['correct', 'horse', 'battery'].join('-')
const users = () => fakeDb.collection('publicUsers')
const post = async (handler, body) => {
  const res = createResponse()
  await handler({ method: 'POST', headers: {}, socket: {}, body }, res)
  return res
}
const registerAs = (email, more = {}) => post(register, { email, password: PASSWORD, name: 'Ann', ...more })

beforeAll(() => { process.env.SSO_PUBLIC_MAGIC_SECRET = 'unit-public' })
afterAll(() => { delete process.env.SSO_PUBLIC_MAGIC_SECRET })
beforeEach(() => { fakeDb.collections.clear(); sendEmail.mockClear(); mailWorks = true })

const accounts = async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4)
  await users().insertOne({ id: 'u1', email: 'social@example.test', socialProviders: { google: { id: 'g1' } } })
  await users().insertOne({ id: 'u2', email: 'pass@example.test', passwordHash })
  await users().insertOne({ id: 'u3', email: 'off@example.test', passwordHash, status: 'disabled' })
}

test('registration answers the same for a new and an existing address, and signs nobody in', async () => {
  await accounts()
  const before = JSON.stringify(users().docs)
  const answers = []
  for (const email of ['social@example.test', 'pass@example.test', 'off@example.test']) answers.push(await registerAs(email))
  expect(JSON.stringify(users().docs)).toBe(before)
  expect(sendEmail.mock.calls.map(([mail]) => [mail.to, mail.subject])).toEqual([
    ['social@example.test', 'You already have an account'], ['pass@example.test', 'You already have an account'],
  ])
  answers.push(await registerAs(' New@Example.test '))
  for (const res of answers) {
    expect([res.statusCode, res.body]).toEqual([202, { status: 'check_email', message: 'Check your e-mail to continue.' }])
    expect(res.headers['Set-Cookie']).toBeUndefined()
  }
  expect(users().docs[3]).toMatchObject({ email: 'new@example.test', emailVerified: false })
  expect(sendEmail).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'new@example.test', subject: 'Confirm your e-mail address' }))
})

test('registering again before the address is confirmed sends the link again only with the same password', async () => {
  await registerAs('new@example.test')
  await registerAs('new@example.test')
  await registerAs('new@example.test', { password: 'something-else-1' })
  expect(users().docs).toHaveLength(1)
  expect(sendEmail.mock.calls.map(([mail]) => mail.subject)).toEqual(['Confirm your e-mail address', 'Confirm your e-mail address', 'You already have an account'])
})

test('two registrations at the same time and a broken mail service give the common answers', async () => {
  const spy = jest.spyOn(users(), 'findOne').mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'other' })
  expect((await registerAs('race@example.test')).statusCode).toBe(202)
  spy.mockRestore()
  await accounts()
  mailWorks = false
  sendEmail.mockRejectedValue(new Error('down'))
  const answers = [await registerAs('pass@example.test'), await registerAs('new@example.test')]
  sendEmail.mockResolvedValue({ success: true })
  expect(answers.map((res) => [res.statusCode, res.body.error])).toEqual([[503, 'email_failed'], [503, 'email_failed']])
})

test('wrong kinds of values answer 400', async () => {
  expect((await registerAs('new@example.test', { password: 12345678 })).statusCode).toBe(400)
  expect((await registerAs({ $ne: null })).statusCode).toBe(400)
})

test.each([['login', login], ['resend-pin', resendPin]])('%s: one answer and one password check for every cause', async (_name, handler) => {
  await accounts()
  await passwordMatches(null, 'warm-up')
  const compare = jest.spyOn(bcrypt, 'compare')
  const bodies = []
  for (const email of ['nobody@example.test', 'social@example.test', 'pass@example.test', 'off@example.test']) {
    compare.mockClear()
    const res = await post(handler, { email, password: 'not-the-password' })
    expect(res.statusCode).toBe(401)
    expect(compare).toHaveBeenCalledTimes(1)
    bodies.push(JSON.stringify(res.body))
  }
  compare.mockRestore()
  expect(new Set(bodies).size).toBe(1)
  expect(bodies[0]).toContain('invalid_credentials')
})

test('a code for an unknown address answers like an expired code', async () => {
  await accounts()
  const answers = [await post(verifyPin, { email: 'nobody@example.test', pin: '123456' }), await post(verifyPin, { email: 'pass@example.test', pin: '123456' })]
  expect(answers[0].statusCode).toBe(401)
  expect(answers[0].body).toEqual(answers[1].body)
})

test('a new account signs in with its password after the address is confirmed; an older one as always', async () => {
  await registerAs('new@example.test')
  const refused = await post(login, { email: 'new@example.test', password: PASSWORD })
  expect([refused.statusCode, refused.body.error]).toEqual([403, 'email_not_verified'])
  await accounts()
  expect((await post(login, { email: 'pass@example.test', password: PASSWORD })).statusCode).toBe(200)
})

test('a changed address has to be confirmed again', async () => {
  await users().insertOne({ id: 'u9', email: 'a@example.test', emailVerified: true })
  expect((await updatePublicUser('u9', { name: 'B' })).emailVerified).toBe(true)
  expect((await updatePublicUser('u9', { email: 'b@example.test' })).emailVerified).toBeUndefined()
})
