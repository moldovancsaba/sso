import { jest } from '@jest/globals'
import { FakeDb, createResponse } from './helpers/fakeDb.mjs'

// The whole chain with the real case ledger: approval -> Camera -> Messmass -> Fanmass pull -> receipts.
// Runs on the in-memory database; set TEST_MONGODB_URI (a local replica set, never production) for a real one.
const PHOTO = '507f1f77bcf86cd799439011'
const PHOTO_2 = '507f1f77bcf86cd799439012'
const ADMIN = { type: 'admin', id: 'admin-1' }
const FANMASS = { type: 'service', id: 'fanmass-client', clientId: 'fanmass-client' }

process.env.SSO_PRIVACY_CASE_KEYRING = JSON.stringify({ v1: 'a'.repeat(64) })
process.env.SSO_PRIVACY_CASE_ACTIVE_KEY_VERSION = 'v1'
process.env.SSO_PRIVACY_CASE_HMAC_KEY = 'b'.repeat(64)
process.env.SSO_PRIVACY_BACKUP_RETENTION_DAYS = '30'
process.env.SSO_PRIVACY_CAMERA_BASE_URL = 'https://camera.example.test'
process.env.SSO_PRIVACY_CAMERA_RESOLVER_SECRET = 'camera-secret'
process.env.SSO_PRIVACY_MESSMASS_BASE_URL = 'https://messmass.example.test'
process.env.SSO_PRIVACY_MESSMASS_SECRET = 'messmass-secret'
process.env.SSO_PRIVACY_TARGET_CLIENTS = JSON.stringify({ fanmass: 'fanmass-client' })

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
const validateAccessToken = jest.fn()
let db
let client
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => db }))
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger }))
jest.unstable_mockModule('../lib/auth.mjs', () => ({ requireUnifiedAdmin: jest.fn(async (req, res) => { res.status(401).json({ error: 'unauthorized' }); return null }) }))
jest.unstable_mockModule('../lib/oauth/middleware.mjs', () => ({ validateAccessToken, hasScope: (token, scope) => token.scope.split(' ').includes(scope) }))

const { createErasureCase, transitionErasureCase, resumeErasureCoordinator } = await import('../lib/privacy/erasureCases.mjs')
const { processOneErasureStep } = await import('../lib/privacy/erasureCoordinator.mjs')
const { leaseFanmassIntents, recordFanmassReceipt } = await import('../lib/privacy/fanmassIntents.mjs')
const { logDailyEscalation, summarizeCoordinator } = await import('../lib/privacy/coordinatorSummary.mjs')
const { default: intentsRoute } = await import('../pages/api/internal/privacy/fanmass-intents/index.js')
const { default: receiptRoute } = await import('../pages/api/internal/privacy/fanmass-intents/[intentId]/receipt.js')
const { default: summaryRoute } = await import('../pages/api/internal/privacy/coordinator-summary.js')

let photos
let messmassFails
let backup
let clock
let calls
const later = (ms) => { clock = new Date(clock.getTime() + ms) }
const step = () => processOneErasureStep({ now: () => clock })
const lease = (limit = 10) => leaseFanmassIntents({ db, limit, now: clock })
const receipt = (intentId, body) => recordFanmassReceipt({ db, intentId, body, now: clock })
const readCase = (requestId) => db.collection('privacyErasureCases').findOne({ requestId })
const json = (data) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } })

async function run(steps = 8) {
  let result
  for (let i = 0; i < steps; i += 1) { result = await step(); later(16 * 60_000) }
  return result
}

async function approvedCase(ids = [PHOTO], eventIds = ['event-1', 'event-2']) {
  photos = ids.map((id, i) => ({ photo_id: id, submission_id: `submission-${i}`, event_ids: eventIds, partner_id: 'partner-1' }))
  const created = await createErasureCase({ body: { source: 'admin', subjectRef: { kind: 'camera_photo', id: PHOTO } }, idempotencyKey: `case-${Math.random()}-0123456789`, actor: ADMIN })
  const requestId = (created.case || created).requestId
  for (const body of [{ action: 'verify', method: 'manual_document_check' }, { action: 'ready_for_decision' }, { action: 'approve' }]) {
    await transitionErasureCase({ requestId, body, actor: ADMIN })
  }
  return requestId
}

beforeAll(async () => {
  if (!process.env.TEST_MONGODB_URI) return
  const { MongoClient } = await import('mongodb')
  client = await new MongoClient(process.env.TEST_MONGODB_URI).connect()
})
afterAll(() => client?.close())

beforeEach(async () => {
  if (client) {
    db = client.db('sso_intent_test')
    await Promise.all((await db.collections()).map((c) => c.deleteMany({})))
  } else db = new FakeDb()
  clock = new Date(Date.now() + 60_000)
  messmassFails = 0
  backup = { photo_count: 1, remaining: 0 }
  calls = []
  Object.values(logger).forEach((fn) => fn.mockReset())
  validateAccessToken.mockReset()
  global.fetch = jest.fn(async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(url)
    if (url.endsWith('/resolve-subject')) {
      const index = body.cursor ? Number(body.cursor) : 0
      const last = index >= photos.length - 1
      return json({ request_id: body.request_id, status: 'resolved', matches: [photos[index]], complete: last, next_cursor: last ? null : String(index + 1) })
    }
    if (url.endsWith('/privacy/erase')) return json({ photos: [{ photo_id: body.photos[0].photo_id, status: 'media_erased' }] })
    if (url.endsWith('/backup-inventory')) return json({ version: 1, request_id: body.request_id, collections: [], ...backup })
    if (url.startsWith('https://messmass')) {
      if (messmassFails-- > 0) return new Response('{}', { status: 503 })
      return json({ status: 'deleted' })
    }
    throw new Error(`unexpected call ${url}`)
  })
})

describe('Fanmass pull queue', () => {
  it('queues one intent per event, runs Messmass without Fanmass, and finishes only on every receipt', async () => {
    const requestId = await approvedCase()
    expect(await run()).toEqual({ status: 'waiting_for_fanmass' })
    expect(calls.filter((url) => url.startsWith('https://messmass'))).toHaveLength(2)
    expect(calls.some((url) => url.includes('fanmass'))).toBe(false)
    expect((await readCase(requestId)).targets.messmass.status).toBe('pending')
    expect((await readCase(requestId)).coordinator.downstreams).toEqual([
      { target: 'fanmass', status: 'pending 2 / review 0 / complete 0', attempts: 0 },
      { target: 'messmass', status: 'complete 2', attempts: 1 },
    ])

    const intents = await lease()
    expect(intents.map((row) => row.cameraEventId).sort()).toEqual(['event-1', 'event-2'])
    expect(Object.keys(intents[0]).sort()).toEqual(['attempt', 'cameraEventId', 'cameraPhotoId', 'intentId', 'leaseUntil', 'requestId'])
    await receipt(intents[0].intentId, { status: 'complete', deletedCount: 3 })
    expect((await run(1)).status).toBe('waiting_for_fanmass')
    await receipt(intents[1].intentId, { status: 'complete', deletedCount: 0, reasonCode: 'not_held' })
    expect((await run(1)).status).toBe('awaiting_backup_receipt')
    const { targets } = await readCase(requestId)
    expect([targets.camera.status, targets.fanmass.status, targets.messmass.status, targets.camera_backup.status]).toEqual(['deleted', 'deleted', 'deleted', 'pending'])
  })

  it('records not_found, never deleted, when Fanmass held nothing', async () => {
    const requestId = await approvedCase([PHOTO], ['event-1'])
    await run()
    const [intent] = await lease()
    await receipt(intent.intentId, { status: 'complete', deletedCount: 0, reasonCode: 'not_held' })
    await run(1)
    expect((await readCase(requestId)).targets.fanmass.status).toBe('not_found')
  })

  it('blocks on a review and asks Fanmass again after "Resume coordinator"', async () => {
    const requestId = await approvedCase([PHOTO], ['event-1'])
    await run()
    const [intent] = await lease()
    await receipt(intent.intentId, { status: 'route_review_required' })
    expect(await run(1)).toEqual({ status: 'needs_review', reason: 'fanmass_review_required' })
    expect((await readCase(requestId)).coordinator).toMatchObject({ blocked: true, lastErrorCode: 'fanmass_review_required' })
    expect(await run(1)).toEqual({ status: 'idle' })

    await resumeErasureCoordinator({ requestId, reasonCode: 'technical_failure', actor: ADMIN })
    expect((await run(1)).status).toBe('waiting_for_fanmass')
    const [again] = await lease()
    expect(again).toMatchObject({ intentId: intent.intentId, attempt: 2 })
    await receipt(again.intentId, { status: 'complete', deletedCount: 1 })
    expect((await run(1)).status).toBe('awaiting_backup_receipt')
  })

  it('keeps the progress of a second photo when Messmass fails, and queues each photo once', async () => {
    const requestId = await approvedCase([PHOTO, PHOTO_2], ['event-1'])
    expect((await run(1)).status).toBe('photo_erased')
    messmassFails = 1
    expect((await run(1)).status).toBe('retrying')
    expect((await readCase(requestId)).coordinator).toMatchObject({ currentPhoto: { photoId: PHOTO_2, cameraDone: true, fanmassEnqueued: true }, photoCount: 2 })
    await run(3)
    expect((await lease()).map((row) => row.cameraPhotoId).sort()).toEqual([PHOTO, PHOTO_2])
  })

  it('queues a photo that an older version left half way', async () => {
    const requestId = await approvedCase([PHOTO], ['event-1', 'event-2'])
    await db.collection('privacyErasureCases').updateOne({ requestId }, { $set: { coordinator: { snapshotComplete: true, photoCount: 1, currentPhoto: {
      photoId: PHOTO, submissionId: 's', eventIds: ['event-1', 'event-2'], partnerId: 'partner-1', cameraDone: true, cameraResult: 'media_erased', backupTombstoneSaved: true,
      fanmassIndex: 1, fanmassPending: true, fanmassDone: false, messmassIndex: 0, messmassDone: false } } } })
    await run(4)
    expect(await lease()).toHaveLength(2)
  })

  it('leases to one caller, offers again after 10 minutes, and holds a pending one for a minute', async () => {
    await approvedCase([PHOTO], ['event-1'])
    await run()
    const [first] = await lease()
    expect(await lease()).toEqual([])
    later(10 * 60_000)
    expect((await lease())[0]).toMatchObject({ intentId: first.intentId, attempt: 2 })
    await receipt(first.intentId, { status: 'pending' })
    expect(await lease()).toEqual([])
    later(60_000)
    expect(await lease()).toHaveLength(1)
  })

  it('accepts a repeated receipt and refuses a different or incomplete one', async () => {
    await approvedCase([PHOTO], ['event-1'])
    await run()
    const [{ intentId }] = await lease()
    for (const body of [undefined, { status: 'deleted' }, { status: 'complete' }, { status: 'complete', deletedCount: -1 }, { status: 'failed', reasonCode: 'Free text!' }]) {
      await expect(receipt(intentId, body)).rejects.toMatchObject({ status: 400 })
    }
    await receipt(intentId, { status: 'complete', deletedCount: 1 })
    expect((await receipt(intentId, { status: 'complete', deletedCount: 1 })).state).toBe('complete')
    await expect(receipt(intentId, { status: 'failed' })).rejects.toMatchObject({ status: 409, code: 'intent_already_terminal' })
    await expect(receipt('0e5c7a31-166d-4125-9b17-34f5704c2f3a', { status: 'failed' })).rejects.toMatchObject({ status: 404 })
    await expect(receipt({ $ne: null }, { status: 'failed' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('backup step', () => {
  const DAY = 86_400_000
  async function waitingCase() {
    const requestId = await approvedCase([PHOTO], ['event-1'])
    await run()
    const [intent] = await lease()
    await receipt(intent.intentId, { status: 'complete', deletedCount: 1 })
    expect((await step()).status).toBe('awaiting_backup_receipt')
    return requestId
  }

  it('waits the whole backup lifetime, then closes the case with evidence', async () => {
    const requestId = await waitingCase()
    later(30 * DAY - 60_000)
    expect(await step()).toEqual({ status: 'idle' })
    later(60_000)
    expect(await step()).toEqual({ status: 'completed' })
    const done = await readCase(requestId)
    expect(done.state).toBe('completed')
    expect(done.targets.camera_backup).toMatchObject({ status: 'deleted', evidence: { provider: 'camera_atlas', remainingObjectCount: 0, deletedObjectCount: 1, verifiedAt: clock.toISOString() } })
    expect(done.coordinator).toMatchObject({ status: 'completed', lastErrorCode: null })
    expect(done.coordinator.leaseToken).toBeUndefined()
    expect(await step()).toEqual({ status: 'idle' })
  })

  it('never closes a case while a hand-made copy holds the photo, and goes on after "Resume coordinator"', async () => {
    const requestId = await waitingCase()
    backup.remaining = 1
    later(30 * DAY)
    expect(await step()).toEqual({ status: 'needs_review', reason: 'backup_copy_found' })
    expect((await readCase(requestId)).targets.camera_backup.status).toBe('pending')
    expect((await summarizeCoordinator({ db, now: clock })).counts.needsReview).toBe(1)
    backup.remaining = 0
    await resumeErasureCoordinator({ requestId, reasonCode: 'technical_failure', actor: ADMIN })
    expect(await step()).toEqual({ status: 'completed' })
  })

  it('stops when Camera does not know every deleted photo, and retries when Camera is down', async () => {
    const requestId = await waitingCase()
    later(30 * DAY)
    const online = global.fetch
    global.fetch = jest.fn(async () => { throw new Error('down') })
    expect(await step()).toEqual({ status: 'retrying', reason: 'integration_unavailable' })
    global.fetch = online
    backup.photo_count = 0
    later(16 * 60_000)
    expect(await step()).toEqual({ status: 'needs_review', reason: 'camera_backup_inventory_incomplete' })
    expect((await readCase(requestId)).state).toBe('deleting')
  })

  it('leaves the case to a person when no backup lifetime is configured, and does not call the wait slow', async () => {
    await waitingCase()
    later(29 * DAY)
    expect((await summarizeCoordinator({ db, now: clock })).counts.deletingOver72h).toBe(0)
    later(2 * DAY)
    delete process.env.SSO_PRIVACY_BACKUP_RETENTION_DAYS
    try { expect(await step()).toEqual({ status: 'idle' }) } finally { process.env.SSO_PRIVACY_BACKUP_RETENTION_DAYS = '30' }
  })
})

describe('routes and daily summary', () => {
  const call = async (handler, req) => { const res = createResponse(); await handler({ method: 'GET', headers: {}, query: {}, ...req }, res); return res }
  const bearer = { authorization: 'Bearer token' }

  it('lets only the Fanmass service in', async () => {
    const token = { userId: null, audience: 'sso', scope: 'sso:privacy.write', clientId: FANMASS.clientId }
    for (const [handler, method] of [[intentsRoute, 'GET'], [receiptRoute, 'POST']]) {
      expect((await call(handler, { method })).statusCode).toBe(401)
      for (const [bad, code] of [[null, 401], [{ ...token, userId: 'user' }, 403], [{ ...token, audience: 'other' }, 403], [{ ...token, scope: 'sso:privacy.read' }, 403], [{ ...token, clientId: 'camera-client' }, 403]]) {
        validateAccessToken.mockResolvedValueOnce(bad)
        expect((await call(handler, { method, headers: bearer })).statusCode).toBe(code)
      }
    }
    expect((await call(summaryRoute, {})).statusCode).toBe(401)
    validateAccessToken.mockResolvedValue(token)
    const ok = await call(intentsRoute, { headers: bearer })
    expect(ok.body).toEqual({ success: true, intents: [] })
    expect(ok.headers['Cache-Control']).toContain('no-store')
    expect((await call(intentsRoute, { headers: bearer, query: { limit: '51' } })).statusCode).toBe(400)
    expect((await call(receiptRoute, { method: 'POST', headers: bearer, query: { intentId: 'x' }, body: { status: 'failed' } })).statusCode).toBe(404)
  })

  it('counts stuck and near-due cases without any id, and logs once per day', async () => {
    const requestId = await approvedCase([PHOTO], ['event-1'])
    await run()
    const now = new Date(Date.now() + 26 * 86_400_000)
    const summary = await summarizeCoordinator({ db, now })
    expect(summary.counts).toEqual({ needsReview: 0, deletingOver72h: 1, dueWithin7Days: 1, pastDue: 0, fanmassIntentsStale: 1 })
    expect(JSON.stringify(summary)).not.toContain(requestId)
    expect(await logDailyEscalation({ db, now })).toBe(true)
    if (client) expect(await logDailyEscalation({ db, now })).toBe(false)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ event: 'privacy_case_escalation', deletingOver72h: 1 }))
  })
})
