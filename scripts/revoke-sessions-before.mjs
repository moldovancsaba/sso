#!/usr/bin/env node
/**
 * scripts/revoke-sessions-before.mjs
 * WHAT: Ends, once, every public session created before a given time and still live.
 * WHY: Until 5.44.4 the session cookie (including the whole token) was written to the
 *      production log on every sign-in (security-embargo issue 34). Every session created
 *      before the fix was deployed must be treated as exposed.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name,
 *      backs up _id + the three touched fields (never tokenHash or userId), then a
 *      field-scoped $set of expiresAt, revokedAt and revokeReason, then a verify.
 *
 *   node scripts/revoke-sessions-before.mjs --before=<ISO time of the fix deploy>          # dry run
 *   node scripts/revoke-sessions-before.mjs --before=<ISO> --apply [--confirm-db=sso]     # write
 *   node scripts/revoke-sessions-before.mjs --restore=<backup.ejson> [--apply]            # undo
 *
 * Exit: 0 done | 1 refused or verify mismatch | 2 usage | 3 target unreachable.
 */
import { openWriteGuard, restoreFromBackup, runGuarded, GuardError } from './lib/writeGuard.mjs'

export const REVOKE_REASON = 'ss005_log_exposure'

function arg(argv, name) {
  const eq = argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null
}

export async function revokeSessionsBefore({ argv = process.argv.slice(2), guardOptions = {}, now = () => new Date() } = {}) {
  const restore = arg(argv, 'restore')
  const guard = await openWriteGuard({ script: 'revoke-sessions-before', argv, ...guardOptions })
  try {
    if (restore) {
      return await restoreFromBackup(restore, { db: guard.db, apply: !guard.dryRun, io: guardOptions.io })
    }

    const beforeRaw = arg(argv, 'before')
    const before = beforeRaw ? new Date(beforeRaw) : null
    if (!before || Number.isNaN(before.getTime())) {
      throw new GuardError('--before=<ISO time> is required (the Ready time of the fix deployment)', 2, 'usage')
    }
    const beforeIso = before.toISOString()
    const nowIso = now().toISOString()
    if (beforeIso > nowIso) throw new GuardError('--before is in the future', 2, 'usage')

    const sessions = guard.db.collection('publicSessions')
    // WHAT: The time filter compares ISO strings; refuse if any document is not a string.
    const nonString = await sessions.countDocuments({ createdAt: { $not: { $type: 'string' } } })
    if (nonString > 0) {
      throw new GuardError(`${nonString} sessions have a non-string createdAt; refusing to compare times`, 1, 'non_string_created_at')
    }

    await guard.plan({
      collection: 'publicSessions',
      filter: { createdAt: { $lt: beforeIso }, expiresAt: { $gt: nowIso } },
      update: { $set: { expiresAt: nowIso, revokedAt: nowIso, revokeReason: REVOKE_REASON } },
    })
    const report = await guard.apply()
    const plan = report.plans[0] || { matched: 0, modified: 0 }
    const result = { event: 'sso_sessions_revoked_bulk', reason: REVOKE_REASON, before: beforeIso, matched: plan.matched, modified: plan.modified, backupFile: report.backupFile, mode: report.mode }
    console.log(JSON.stringify(result))
    return result
  } finally {
    await guard.close()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runGuarded(() => revokeSessionsBefore())
}
