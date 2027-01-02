import { generateKeyPairSync } from 'node:crypto'
import { jest } from '@jest/globals'
import jwt from 'jsonwebtoken'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
})
process.env.SSO_JWT_PRIVATE_KEY = privateKey
process.env.SSO_JWT_PUBLIC_KEY = publicKey

const { generateAccessToken, generateIdToken } = await import('../lib/oauth/tokens.mjs')
const { default: userinfo } = await import('../pages/api/oauth/userinfo.js')

const idTokenSays = async (userId) =>
  jwt.decode((await generateIdToken({ userId, clientId: 'app', scope: 'openid email' })).token).email_verified

test.each([[undefined, false], [false, false], ['yes', false], [true, true]])('stored %s: the ID token and userinfo say %s', async (stored, expected) => {
  fakeDb.collections.clear()
  await fakeDb.collection('publicUsers').insertOne({ id: 'u1', email: 'ann@example.test', ...(stored !== undefined && { emailVerified: stored }) })
  expect(await idTokenSays('u1')).toBe(expected)

  const res = createResponse()
  const { token } = await generateAccessToken({ userId: 'u1', clientId: 'app', scope: 'openid email' })
  await userinfo({ method: 'GET', headers: { authorization: `Bearer ${token}` } }, res)
  expect([res.statusCode, res.body.email_verified]).toEqual([200, expected])
})

test('a person in both account lists gets the value of the user account', async () => {
  fakeDb.collections.clear()
  await fakeDb.collection('users').insertOne({ id: 'a1', email: 'boss@example.test', role: 'admin' })
  expect(await idTokenSays('a1')).toBe(false)
  await fakeDb.collection('publicUsers').insertOne({ id: 'a1', email: 'boss@example.test', emailVerified: true })
  expect(await idTokenSays('a1')).toBe(true)
})
