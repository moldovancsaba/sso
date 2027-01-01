import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/auth.mjs', () => ({ requireUnifiedAdmin: async () => ({ id: 'admin-1', role: 'admin' }) }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const { default: handler } = await import('../pages/api/admin/public-users/index.js')

async function list(query = {}) {
  const res = createResponse()
  await handler({ method: 'GET', query, headers: {} }, res)
  return res.body.users
}

describe('GET /api/admin/public-users', () => {
  beforeAll(async () => {
    const users = fakeDb.collection('publicUsers')
    await users.insertOne({ id: 'password', email: 'a@example.com', passwordHash: 'secret-hash', status: 'active' })
    await users.insertOne({ id: 'both', email: 'b@example.com', passwordHash: 'secret-hash', socialProviders: { google: { id: 'g' } } })
    await users.insertOne({ id: 'off', email: 'c@example.com', socialProviders: { facebook: { id: 'f' } }, status: 'disabled' })
  })

  test('names the password method as the unlink endpoint does, and never sends the hash', async () => {
    const users = await list()
    expect(Object.fromEntries(users.map((user) => [user.id, user.loginMethods]))).toEqual({
      password: ['password'], both: ['password', 'google'], off: ['facebook'],
    })
    expect(JSON.stringify(users)).not.toContain('secret-hash')
  })

  test('the active filter keeps users without a stored status', async () => {
    expect((await list({ filter: 'active' })).map((user) => user.id).sort()).toEqual(['both', 'password'])
  })
})
