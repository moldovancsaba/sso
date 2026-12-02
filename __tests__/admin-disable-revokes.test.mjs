import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
const revokeAllUserSessions = jest.fn(async () => 3)
const revokeUserRefreshTokens = jest.fn(async () => 2)
const logAuditEvent = jest.fn(async () => 'audit-1')
const admin = { id: 'admin-1', email: 'admin@example.com', role: 'admin' }

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => fakeDb }))
jest.unstable_mockModule('../lib/auth.mjs', () => ({ requireUnifiedAdmin: async () => admin }))
jest.unstable_mockModule('../lib/publicSessions.mjs', () => ({ revokeAllUserSessions }))
jest.unstable_mockModule('../lib/oauth/tokens.mjs', () => ({ revokeUserRefreshTokens }))
jest.unstable_mockModule('../lib/auditLog.mjs', () => ({ logAuditEvent, AuditAction: { USER_DISABLED: 'user.disabled' } }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

const { default: handler } = await import('../pages/api/admin/public-users/[id].js')

const patch = (id, status) => ({ method: 'PATCH', query: { id }, headers: {}, body: { status } })

beforeEach(async () => {
  fakeDb.collections.clear()
  jest.clearAllMocks()
  await fakeDb.collection('publicUsers').insertOne({ id: 'u1', status: 'active' })
  await fakeDb.collection('publicUsers').insertOne({ id: 'admin-1', status: 'active' })
})

describe('PATCH /api/admin/public-users/{id}', () => {
  test('PATCH disabled calls both revocations and returns counts', async () => {
    const res = createResponse()
    await handler(patch('u1', 'disabled'), res)
    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject({ success: true, revokedSessions: 3, revokedRefreshTokens: 2 })
    expect(revokeAllUserSessions).toHaveBeenCalledWith('u1', 'account_disabled')
    expect(revokeUserRefreshTokens).toHaveBeenCalledWith('u1', null, 'account_disabled')
    expect((await fakeDb.collection('publicUsers').findOne({ id: 'u1' })).status).toBe('disabled')
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.disabled', resourceId: 'u1' }))
  })

  test('refuses to disable self', async () => {
    const res = createResponse()
    await handler(patch('admin-1', 'disabled'), res)
    expect(res.statusCode).toBe(400)
    expect(res.body.error).toBe('cannot_disable_self')
    expect((await fakeDb.collection('publicUsers').findOne({ id: 'admin-1' })).status).toBe('active')
    expect(revokeAllUserSessions).not.toHaveBeenCalled()
  })

  test('a failed revocation answers 500 revocation_incomplete', async () => {
    revokeUserRefreshTokens.mockRejectedValueOnce(new Error('db down'))
    const res = createResponse()
    await handler(patch('u1', 'disabled'), res)
    expect(res.statusCode).toBe(500)
    expect(res.body.error).toBe('revocation_incomplete')
  })

  test('re-enabling revokes nothing', async () => {
    const res = createResponse()
    await handler(patch('u1', 'active'), res)
    expect(res.statusCode).toBe(200)
    expect(revokeAllUserSessions).not.toHaveBeenCalled()
  })
})
