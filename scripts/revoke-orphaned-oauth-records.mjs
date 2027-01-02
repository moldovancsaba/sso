#!/usr/bin/env node
/**
 * scripts/revoke-orphaned-oauth-records.mjs
 * WHAT: Ends, once, the live refresh tokens and consents of users who have no account any more.
 * WHY: A deletion removes these records today; records left by earlier deletions end here.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name and makes a
 *      backup of the touched fields. Undo with scripts/restore-write-backup.mjs.
 *
 *   node scripts/revoke-orphaned-oauth-records.mjs             # counts only
 *   node scripts/revoke-orphaned-oauth-records.mjs --apply     # write
 */
import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { isMain } from './lib/scriptCli.mjs'

const LIVE = { revoked_at: null }

export async function revokeOrphanedOAuthRecords({ argv = process.argv.slice(2), guardOptions = {}, now = () => new Date() } = {}) {
  const guard = await openWriteGuard({ script: 'revoke-orphaned-oauth-records', argv, ...guardOptions })
  try {
    const idsIn = async (collection, filter, field) =>
      (await guard.db.collection(collection).find(filter, { projection: { [field]: 1, _id: 0 } }).toArray())
        .map((doc) => doc[field]).filter((id) => typeof id === 'string' && id)

    const holders = [...new Set([...await idsIn('refreshTokens', LIVE, 'user_id'), ...await idsIn('userConsents', LIVE, 'user_id')])]
    // An admin account counts as an account too.
    const known = new Set([...await idsIn('publicUsers', { id: { $in: holders } }, 'id'), ...await idsIn('users', { id: { $in: holders } }, 'id')])
    const orphans = holders.filter((id) => !known.has(id))
    const revokedAt = now().toISOString()
    const filter = { ...LIVE, user_id: { $in: orphans } }

    await guard.plan({ collection: 'refreshTokens', filter, update: { $set: { revoked_at: revokedAt, revoke_reason: 'orphaned_user' } } })
    await guard.plan({ collection: 'userConsents', filter, update: { $set: { revoked_at: revokedAt } } })
    const report = await guard.apply()
    const [refreshTokens, consents] = ['refreshTokens', 'userConsents'].map((name) => report.plans.find((plan) => plan.collection === name)?.matched ?? 0)
    const result = { event: 'sso_oauth_orphans_backfill', mode: report.mode, users: orphans.length, refreshTokens, consents }
    console.log(JSON.stringify(result))
    return result
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => revokeOrphanedOAuthRecords())
}
