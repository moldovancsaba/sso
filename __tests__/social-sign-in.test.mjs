import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
const sendEmail = jest.fn(async () => ({ success: true }))
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: jest.fn(async () => {}) }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logSecurityEvent: jest.fn(), logRateLimitExceeded: jest.fn() }))
jest.unstable_mockModule('../lib/email.mjs', () => ({ sendEmail, isMailServiceUp: async () => true }))

const { decideLink } = await import('../lib/socialSignIn.mjs')
const google = await import('../lib/google.mjs')
const facebook = await import('../lib/facebook.mjs')
const { default: magicLogin } = await import('../pages/api/public/magic-login.js')

beforeAll(() => { process.env.SSO_PUBLIC_MAGIC_SECRET = 'unit-public' })
afterAll(() => { delete process.env.SSO_PUBLIC_MAGIC_SECRET })
beforeEach(() => { fakeDb.collections.clear(); sendEmail.mockClear() })

const users = () => fakeDb.collection('publicUsers')
const googleProfile = (more) => ({ id: 'g1', email: 'Ann@example.test', name: 'Ann', verified_email: true, ...more })
const facebookProfile = (more) => ({ id: 'f1', email: 'Ann@example.test', name: 'Ann', ...more })
const ann = (more) => users().insertOne({ id: 'u1', email: 'ann@example.test', passwordHash: 'hash', ...more })
const press = async () => {
  const res = createResponse()
  const token = decodeURIComponent(sendEmail.mock.calls[0][0].text.match(/token=(\S+)/)[1])
  await magicLogin({ method: 'POST', headers: {}, socket: {}, body: { token } }, res)
  return res
}

test.each([
  [true, { id: 'x' }, { id: 'y' }, 'login_existing'],
  [false, { id: 'x' }, null, 'login_existing'],
  [false, null, null, 'create'],
  [true, null, { emailVerified: true }, 'link'],
  [true, null, {}, 'link_and_reset'],
  [true, null, { emailVerified: false }, 'link_and_reset'],
  [false, null, { emailVerified: true }, 'confirm_by_email'],
])('decision: provider checked=%s, by id=%j, by e-mail=%j -> %s', (emailVerified, byId, byEmail, expected) => {
  expect(decideLink({ emailVerified }, byId, byEmail)).toBe(expected)
})

test.each([['google', google, googleProfile], ['facebook', facebook, facebookProfile]])(
  '%s: a person who is connected already gets the same account, and nothing else changes', async (provider, lib, profile) => {
    const connection = { id: profile().id, email: 'old@example.test' }
    await ann({ socialProviders: { [provider]: connection } })
    const { user, isNewUser } = await lib.linkOrCreateUser(profile({ email: 'changed@example.test' }))
    expect([user.id, isNewUser]).toEqual(['u1', false])
    expect(user).toMatchObject({ email: 'ann@example.test', passwordHash: 'hash', socialProviders: { [provider]: connection } })
    expect(sendEmail).not.toHaveBeenCalled()
  })

test('a connected account from before the ids gets one and nobody else is changed', async () => {
  await users().insertOne({ email: 'other@example.test' })
  await users().insertOne({ email: 'ann@example.test', socialProviders: { google: { id: 'g1' } } })
  const { user } = await google.linkOrCreateUser(googleProfile())
  expect(user).toMatchObject({ email: 'ann@example.test', id: expect.any(String) })
  expect(users().docs[0].socialProviders).toBeUndefined()
})

test('Google joins a confirmed account and keeps its password and Facebook', async () => {
  await ann({ emailVerified: true, socialProviders: { facebook: { id: 'f1' } } })
  const { user } = await google.linkOrCreateUser(googleProfile())
  expect(user).toMatchObject({ id: 'u1', passwordHash: 'hash', socialProviders: { facebook: { id: 'f1' }, google: { id: 'g1' } } })
  expect(sendEmail).not.toHaveBeenCalled()
})

test('Google joins an unconfirmed account: the password goes, devices are signed out, the person is told', async () => {
  await ann()
  await fakeDb.collection('publicSessions').insertOne({ userId: 'u1', expiresAt: '2999-01-01T00:00:00.000Z' })
  const { user } = await google.linkOrCreateUser(googleProfile())
  expect(user).toMatchObject({ id: 'u1', emailVerified: true })
  expect(user.passwordHash).toBeUndefined()
  expect(fakeDb.collection('publicSessions').docs[0].revokeReason).toBe('email_owner_confirmed')
  expect(sendEmail).toHaveBeenCalledTimes(1)
})

test.each([['facebook', facebook, facebookProfile], ['google', google, () => googleProfile({ verified_email: false })]])(
  '%s without a checked address is connected only through the link in the inbox', async (provider, lib, profile) => {
    await ann({ emailVerified: true })
    expect(await lib.linkOrCreateUser(profile(), { redirectUri: '/api/oauth/authorize?client_id=app' })).toEqual({ confirmByEmail: true })
    expect(users().docs[0].socialProviders).toBeUndefined()
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ann@example.test' }))

    const res = await press()
    expect(res.body).toEqual({ ok: true, redirect: '/api/oauth/authorize?client_id=app' })
    expect(users().docs[0]).toMatchObject({ passwordHash: 'hash', socialProviders: { [provider]: { id: profile().id } } })
    expect((await press()).statusCode).toBe(410)
  })

test('the link does not connect a provider account that belongs to somebody else by now', async () => {
  await ann({ emailVerified: true })
  await facebook.linkOrCreateUser(facebookProfile())
  await users().insertOne({ id: 'u2', email: 'bob@example.test', socialProviders: { facebook: { id: 'f1' } } })
  const res = await press()
  expect(res.statusCode).toBe(400)
  expect(res.headers['Set-Cookie']).toBeUndefined()
})

test('a disabled account is not changed', async () => {
  await ann({ status: 'disabled' })
  await expect(google.linkOrCreateUser(googleProfile())).rejects.toMatchObject({ code: 'account_disabled' })
  expect(users().docs[0].socialProviders).toBeUndefined()
})

test('a new account is confirmed with Google, and with Facebook after the link', async () => {
  expect((await google.linkOrCreateUser(googleProfile())).user.emailVerified).toBe(true)
  fakeDb.collections.clear()
  expect((await facebook.linkOrCreateUser(facebookProfile())).user.emailVerified).toBe(false)
  expect((await press()).statusCode).toBe(200)
  expect(users().docs[0].emailVerified).toBe(true)
})
