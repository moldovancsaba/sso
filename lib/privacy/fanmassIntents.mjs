/**
 * Pull queue for the Fanmass step of a privacy erasure case (issue 166).
 *
 * WHAT: one intent per (case, Camera event, Camera photo). Fanmass leases intents and posts receipts.
 * WHY: Fanmass runs on a machine without a public address, so SSO can never call it.
 * An intent holds opaque ids only: no e-mail, user id or image.
 */
import { randomUUID } from 'node:crypto'

const COLLECTION = 'privacyFanmassIntents'
const LEASE_MS = 10 * 60_000
const PENDING_DELAY_MS = 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STATE_BY_STATUS = new Map([
  ['pending', 'pending'],
  ['complete', 'complete'],
  ['route_review_required', 'review_required'],
  ['memory_review_required', 'review_required'],
  ['failed', 'failed'],
])

export class FanmassIntentError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code }
}

let indexed
async function collection(db) {
  const intents = db.collection(COLLECTION)
  indexed ||= Promise.all([
    intents.createIndex({ requestId: 1, cameraEventId: 1, cameraPhotoId: 1 }, { unique: true, name: 'uniq_fanmass_intent_target' }),
    intents.createIndex({ intentId: 1 }, { unique: true, name: 'uniq_fanmass_intent_id' }),
    intents.createIndex({ state: 1, leaseUntil: 1, createdAt: 1 }, { name: 'fanmass_intent_due' }),
  ]).catch((error) => { indexed = undefined; throw error })
  await indexed
  return intents
}

export async function enqueueFanmassIntents({ db, requestId, photoId, eventIds, now }) {
  const intents = await collection(db)
  for (const cameraEventId of eventIds) {
    await intents.updateOne(
      { requestId, cameraEventId, cameraPhotoId: photoId },
      { $setOnInsert: { intentId: randomUUID(), state: 'pending', leaseUntil: null, attempts: 0, receipt: null, createdAt: now, updatedAt: now, completedAt: null } },
      { upsert: true },
    )
  }
}

/** Hand out due intents; findOneAndUpdate gives each one to a single caller. */
export async function leaseFanmassIntents({ db, limit, now = new Date() }) {
  const intents = await collection(db)
  const leased = []
  while (leased.length < limit) {
    const found = await intents.findOneAndUpdate(
      { state: { $in: ['pending', 'leased'] }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
      { $set: { state: 'leased', leaseUntil: new Date(now.getTime() + LEASE_MS), updatedAt: now }, $inc: { attempts: 1 } },
      { sort: { createdAt: 1 }, returnDocument: 'after' },
    )
    if (!found) break
    leased.push({
      intentId: found.intentId,
      requestId: found.requestId,
      cameraEventId: found.cameraEventId,
      cameraPhotoId: found.cameraPhotoId,
      attempt: found.attempts,
      leaseUntil: found.leaseUntil.toISOString(),
    })
  }
  return leased
}

/**
 * Idempotent without an Idempotency-Key: repeating the final status returns the stored result, and a
 * different final status is refused.
 */
export async function recordFanmassReceipt({ db, intentId, body, now = new Date() }) {
  const state = STATE_BY_STATUS.get(body?.status)
  const { reasonCode = null, deletedCount = null } = body || {}
  if (!state
    || (reasonCode !== null && (typeof reasonCode !== 'string' || !/^[a-z0-9_]{1,64}$/.test(reasonCode)))
    || (deletedCount !== null && (!Number.isSafeInteger(deletedCount) || deletedCount < 0))
    // "Finished" must say how much was removed: the case records not_found when it is 0.
    || (state === 'complete' && deletedCount === null)) {
    throw new FanmassIntentError(400, 'invalid_receipt')
  }
  if (typeof intentId !== 'string' || !UUID.test(intentId)) throw new FanmassIntentError(404, 'intent_not_found')
  const intents = await collection(db)
  const saved = await intents.findOneAndUpdate(
    { intentId, state: { $in: ['pending', 'leased'] } },
    { $set: {
      state,
      leaseUntil: state === 'pending' ? new Date(now.getTime() + PENDING_DELAY_MS) : null,
      receipt: { status: body.status, reasonCode, deletedCount, at: now },
      updatedAt: now,
      completedAt: state === 'pending' ? null : now,
    } },
    { returnDocument: 'after' },
  )
  if (saved) return saved
  const current = await intents.findOne({ intentId })
  if (!current) throw new FanmassIntentError(404, 'intent_not_found')
  if (current.receipt?.status !== body.status) throw new FanmassIntentError(409, 'intent_already_terminal')
  return current
}

export async function summarizeFanmassIntents({ db, requestId }) {
  const rows = await (await collection(db)).find({ requestId }, { projection: { state: 1, attempts: 1, receipt: 1 } }).toArray()
  const count = (...states) => rows.filter((row) => states.includes(row.state)).length
  return {
    total: rows.length,
    open: count('pending', 'leased'),
    review: count('review_required', 'failed'),
    complete: count('complete'),
    attempts: Math.max(0, ...rows.map((row) => row.attempts)),
    deletedAny: rows.some((row) => row.receipt?.deletedCount > 0),
  }
}

/** An administrator resumed the case: offer the reviewed or failed intents to Fanmass again. */
export async function reopenFanmassIntents({ db, requestId, now }) {
  await (await collection(db)).updateMany(
    { requestId, state: { $in: ['review_required', 'failed'] } },
    { $set: { state: 'pending', leaseUntil: null, updatedAt: now, completedAt: null } },
  )
}
