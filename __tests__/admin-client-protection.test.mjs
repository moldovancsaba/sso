import { jest } from '@jest/globals'
import { createResponse } from './helpers/fakeDb.mjs'

const updateClient = jest.fn(async (clientId, updates) => ({ client_id: clientId, ...updates }))
const deleteClient = jest.fn(async () => true)

jest.unstable_mockModule('../lib/auth.mjs', () => ({ requireUnifiedAdmin: async () => ({ id: 'admin-1', role: 'admin' }) }))
jest.unstable_mockModule('../lib/oauth/clients.mjs', () => ({ getClient: jest.fn(), updateClient, deleteClient }))
jest.unstable_mockModule('../lib/cors.mjs', () => ({ runCors: () => false }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const { default: handler } = await import('../pages/api/admin/oauth-clients/[clientId].js')

async function call(method, clientId, body = {}) {
  const res = createResponse()
  await handler({ method, query: { clientId }, headers: {}, body }, res)
  return res
}

describe('the client the admin console signs in with', () => {
  beforeEach(() => jest.clearAllMocks())

  test('cannot be suspended', async () => {
    expect((await call('PATCH', 'sso-admin-dashboard', { status: 'suspended' })).statusCode).toBe(409)
    expect(updateClient).not.toHaveBeenCalled()
  })

  test('cannot be deleted', async () => {
    expect((await call('DELETE', 'sso-admin-dashboard')).statusCode).toBe(409)
    expect(deleteClient).not.toHaveBeenCalled()
  })

  test('can be edited and activated', async () => {
    expect((await call('PATCH', 'sso-admin-dashboard', { name: 'Admin' })).statusCode).toBe(200)
    expect((await call('PATCH', 'sso-admin-dashboard', { status: 'active' })).statusCode).toBe(200)
  })

  test('other clients can be suspended and deleted', async () => {
    expect((await call('PATCH', 'camera', { status: 'suspended' })).statusCode).toBe(200)
    expect((await call('DELETE', 'camera')).statusCode).toBe(200)
  })
})
