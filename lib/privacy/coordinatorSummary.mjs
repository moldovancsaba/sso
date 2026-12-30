import logger from '../logger.mjs'

const HOUR = 3_600_000
const OPEN = { $nin: ['completed', 'rejected', 'retained_exception'] }

/** Counts only: no request id and no subject data leaves this function. */
export async function summarizeCoordinator({ db, now = new Date() }) {
  const cases = db.collection('privacyErasureCases')
  const ago = (hours) => new Date(now.getTime() - hours * HOUR)
  const [needsReview, deletingOver72h, dueWithin7Days, pastDue, fanmassIntentsStale, oldest] = await Promise.all([
    cases.countDocuments({ state: OPEN, 'coordinator.blocked': true }),
    // A case that only waits for the backups to expire is not slow.
    cases.countDocuments({ state: { $in: ['deleting', 'partially_failed'] }, 'coordinator.status': { $ne: 'awaiting_backup_receipt' }, 'decision.decidedAt': { $lt: ago(72) } }),
    cases.countDocuments({ state: OPEN, dueAt: { $gte: now, $lte: ago(-7 * 24) } }),
    cases.countDocuments({ state: OPEN, dueAt: { $lt: now } }),
    db.collection('privacyFanmassIntents').countDocuments({ state: { $in: ['pending', 'leased'] }, createdAt: { $lt: ago(0.5) } }),
    cases.findOne({ state: OPEN }, { sort: { receivedAt: 1 }, projection: { receivedAt: 1 } }),
  ])
  return {
    generatedAt: now.toISOString(),
    counts: { needsReview, deletingOver72h, dueWithin7Days, pastDue, fanmassIntentsStale },
    oldestOpenCaseAgeHours: oldest?.receivedAt ? Math.floor((now - oldest.receivedAt) / HOUR) : 0,
  }
}

/** Log the counts at most once per UTC day; a warning when a case is stuck or near its deadline. */
export async function logDailyEscalation({ db, now = new Date() }) {
  const day = now.toISOString().slice(0, 10)
  try {
    await db.collection('privacyCoordinatorMeta').updateOne({ _id: 'escalation', day: { $ne: day } }, { $set: { day } }, { upsert: true })
  } catch (error) {
    if (error?.code === 11000) return false // today's line is already written
    throw error
  }
  const { counts } = await summarizeCoordinator({ db, now })
  const level = Object.values(counts).some((count) => count > 0) ? 'warn' : 'info'
  logger[level]('Privacy case escalation summary', { event: 'privacy_case_escalation', ...counts })
  return true
}
