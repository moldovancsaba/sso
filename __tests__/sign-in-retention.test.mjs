import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

const fakeDb = new FakeDb()
const getDb = jest.fn(async () => fakeDb)
const processOneErasureStep = jest.fn(async () => ({ status: 'idle' }))
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb }))
jest.unstable_mockModule('../lib/privacy/erasureCoordinator.mjs', () => ({ processOneErasureStep }))
jest.unstable_mockModule('../lib/privacy/coordinatorSummary.mjs', () => ({ logDailyEscalation: async () => {} }))
const { default: job } = await import('../pages/api/internal/privacy/process-erasure.js')

process.env.SSO_CRON_SECRET = 'made-up-for-this-test'
const run = async (secret = 'made-up-for-this-test') => {
  const res = createResponse()
  await job({ method: 'GET', headers: { authorization: `Bearer ${secret}` } }, res)
  return res
}
const day = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()
const left = () => fakeDb.collection('appAccessLogs').docs.map((log) => log._id)

beforeEach(async () => {
  fakeDb.collections.clear()
  const logs = fakeDb.collection('appAccessLogs')
  await logs.insertOne({ _id: 'old attempt', eventType: 'access_attempt', timestamp: day(91) })
  await logs.insertOne({ _id: 'recent attempt', eventType: 'access_attempt', timestamp: day(89) })
  await logs.insertOne({ _id: 'old permission change', eventType: 'access_granted', timestamp: day(400) })
})

test('the minute job deletes sign-in logs older than 90 days and nothing else', async () => {
  expect((await run()).statusCode).toBe(200)
  expect(left()).toEqual(['recent attempt', 'old permission change'])
})

test('the minute job deletes expired sessions of both kinds and keeps the live ones', async () => {
  for (const name of ['publicSessions', 'adminSessions']) {
    await fakeDb.collection(name).insertOne({ _id: 'expired', expiresAt: day(0.001) })
    await fakeDb.collection(name).insertOne({ _id: 'live', expiresAt: day(-0.001) })
    await fakeDb.collection(name).insertOne({ _id: 'no date' })
  }
  expect((await run()).statusCode).toBe(200)
  for (const name of ['publicSessions', 'adminSessions']) {
    expect(fakeDb.collection(name).docs.map((s) => s._id)).toEqual(['live', 'no date'])
  }
})

test('nothing is deleted without the job secret', async () => {
  expect((await run('wrong')).statusCode).toBe(401)
  expect(left()).toHaveLength(3)
})

test('a failed clean-up does not stop the deletion requests', async () => {
  getDb.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'))
  expect((await run()).statusCode).toBe(200)
  expect(processOneErasureStep).toHaveBeenCalled()
})
