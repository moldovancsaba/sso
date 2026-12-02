#!/usr/bin/env node
/**
 * scripts/merge-duplicate-users.mjs
 * WHAT: Finds public accounts that share an e-mail address, keeps the oldest, points the
 *       duplicates' app permissions at it, and disables the duplicates with a merge marker
 *       ({ status: 'disabled', mergedInto: <kept id>, mergedAt }). Nothing is deleted.
 * WHY: The old version deleted the duplicate accounts outright, with no preview, no backup and
 *      no undo (security-embargo issue 36). A disabled account cannot sign in, and the marker
 *      keeps the history and makes a mistake reversible.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes field-scoped $set only, then verifies.
 *      A duplicate's permission for an app the kept account already holds is left where it is
 *      (re-pointing it would collide with the unique (userId, clientId) index); the account is
 *      disabled either way, and the skipped permissions are reported.
 *
 *   node scripts/merge-duplicate-users.mjs                              # dry run
 *   node scripts/merge-duplicate-users.mjs --apply [--confirm-db=sso]   # write
 *   node scripts/restore-write-backup.mjs --restore=<backup.ejson>      # undo (dry run first)
 *
 * Exit: 0 done | 1 refused or verify mismatch | 2 usage | 3 target unreachable.
 */
import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { isMain } from './lib/scriptCli.mjs'

function createdAtValue(user) {
  const t = user.createdAt ? new Date(user.createdAt).getTime() : 0
  return Number.isNaN(t) ? 0 : t
}

/** Groups not-yet-merged accounts by e-mail; returns [{ email, keep, duplicates }]. */
export function findDuplicateGroups(users) {
  const byEmail = new Map()
  for (const u of users) {
    if (!u.id || !u.email) continue
    if (!byEmail.has(u.email)) byEmail.set(u.email, [])
    byEmail.get(u.email).push(u)
  }
  const groups = []
  for (const [email, list] of byEmail) {
    if (list.length < 2) continue
    // Oldest first; the id breaks ties so the choice is stable across runs.
    const sorted = [...list].sort((a, b) => createdAtValue(a) - createdAtValue(b) || String(a.id).localeCompare(String(b.id)))
    groups.push({ email, keep: sorted[0], duplicates: sorted.slice(1) })
  }
  return groups
}

export async function mergeDuplicateUsers({ argv = process.argv.slice(2), guardOptions = {}, now = () => new Date() } = {}) {
  const print = guardOptions.io?.print ?? ((line) => console.log(line))
  const guard = await openWriteGuard({ script: 'merge-duplicate-users', argv, ...guardOptions })
  try {
    const users = await guard.db
      .collection('publicUsers')
      .find({ mergedInto: { $exists: false } }, { projection: { id: 1, email: 1, createdAt: 1, status: 1 } })
      .toArray()
    const groups = findDuplicateGroups(users)
    if (groups.length === 0) {
      print('No duplicate accounts found; nothing to do.')
      return { groups: 0, duplicates: 0, repointed: 0, skippedPermissions: 0, report: await guard.apply() }
    }

    const mergedAt = now().toISOString()
    let duplicates = 0
    let repointed = 0
    let skippedPermissions = 0
    print(`${groups.length} e-mail address(es) with duplicate accounts`)

    for (const group of groups) {
      const keepId = group.keep.id
      const dupIds = group.duplicates.map((u) => u.id)
      duplicates += dupIds.length
      print(`keep ${keepId} (oldest); disable ${dupIds.join(', ')}`)

      const perms = await guard.db.collection('appPermissions').find({ userId: { $in: [keepId, ...dupIds] } }).toArray()
      const held = new Set(perms.filter((p) => p.userId === keepId).map((p) => p.clientId))
      const move = []
      for (const p of perms.filter((x) => x.userId !== keepId)) {
        if (held.has(p.clientId)) {
          skippedPermissions += 1
          print(`  permission for ${p.clientId} stays on ${p.userId}: the kept account already has one`)
          continue
        }
        held.add(p.clientId)
        move.push(p._id)
      }
      if (move.length > 0) {
        const planned = await guard.plan({
          collection: 'appPermissions',
          filter: { _id: { $in: move }, userId: { $in: dupIds } },
          update: { $set: { userId: keepId } },
        })
        repointed += planned.length
      }

      await guard.plan({
        collection: 'publicUsers',
        filter: { id: { $in: dupIds }, mergedInto: { $exists: false } },
        update: { $set: { status: 'disabled', mergedInto: keepId, mergedAt } },
      })
    }

    const report = await guard.apply()
    print(JSON.stringify({ event: 'sso_duplicate_users_merged', mode: report.mode, groups: groups.length, duplicates, repointed, skippedPermissions, backupFile: report.backupFile }))
    return { groups: groups.length, duplicates, repointed, skippedPermissions, report }
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => mergeDuplicateUsers())
}
