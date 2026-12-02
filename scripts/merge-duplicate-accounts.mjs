#!/usr/bin/env node
/**
 * scripts/merge-duplicate-accounts.mjs - Merge duplicate public user accounts
 *
 * WHAT: For every e-mail address with more than one public account: keeps the oldest account,
 *       copies the duplicates' social providers (and a password hash, if the kept account has
 *       none) onto it, moves the duplicates' sessions, authorization codes and tokens to it, and
 *       disables the duplicates with a merge marker ({ status: 'disabled', mergedInto, mergedAt }).
 * WHY: Before account linking existed, one person could end up with several accounts (password,
 *      Google, Facebook). The old version deleted the duplicates outright; now nothing is
 *      deleted, a disabled account cannot sign in, and a run can be undone from its backup.
 *      App permissions are not moved here; merge-duplicate-users.mjs does that.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes field-scoped $set only, then verifies.
 *
 *   node scripts/merge-duplicate-accounts.mjs                 # dry run
 *   node scripts/merge-duplicate-accounts.mjs --apply         # write
 *   node scripts/restore-write-backup.mjs --restore=<backup.ejson>   # undo (dry run first)
 */

import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { isMain } from './lib/scriptCli.mjs'
import { findDuplicateGroups } from './merge-duplicate-users.mjs'

const MOVED_COLLECTIONS = ['publicSessions', 'authorizationCodes', 'accessTokens', 'refreshTokens']

export async function mergeDuplicateAccounts({ argv = process.argv.slice(2), guardOptions = {}, now = () => new Date() } = {}) {
  const print = guardOptions.io?.print ?? ((line) => console.log(line))
  const guard = await openWriteGuard({ script: 'merge-duplicate-accounts', argv, ...guardOptions })
  try {
    const users = await guard.db.collection('publicUsers').find({ mergedInto: { $exists: false } }).toArray()
    const groups = findDuplicateGroups(users)
    if (groups.length === 0) {
      print('No duplicate accounts found; nothing to do.')
      return await guard.apply()
    }
    print(`${groups.length} e-mail address(es) with duplicate accounts`)
    const stamp = now().toISOString()

    for (const { email, keep: primary, duplicates } of groups) {
      const dupIds = duplicates.map((d) => d.id)
      print(`${email}: keep ${primary.id}; disable ${dupIds.join(', ')}`)

      // WHAT: One plan for the kept account, so its fields are written and verified together.
      const mergedSocialProviders = { ...(primary.socialProviders || {}) }
      let passwordHash = null
      for (const duplicate of duplicates) {
        for (const [provider, data] of Object.entries(duplicate.socialProviders || {})) {
          if (!mergedSocialProviders[provider]) mergedSocialProviders[provider] = data
        }
        if (!primary.passwordHash && !passwordHash && duplicate.passwordHash) passwordHash = duplicate.passwordHash
      }
      const set = { socialProviders: mergedSocialProviders, updatedAt: stamp }
      if (passwordHash) set.passwordHash = passwordHash
      await guard.plan({ collection: 'publicUsers', filter: { _id: primary._id }, update: { $set: set } })

      for (const collection of MOVED_COLLECTIONS) {
        if ((await guard.db.collection(collection).countDocuments({ userId: { $in: dupIds } })) === 0) continue
        await guard.plan({ collection, filter: { userId: { $in: dupIds } }, update: { $set: { userId: primary.id } } })
      }

      await guard.plan({
        collection: 'publicUsers',
        filter: { id: { $in: dupIds }, mergedInto: { $exists: false } },
        update: { $set: { status: 'disabled', mergedInto: primary.id, mergedAt: stamp } },
      })
    }

    return await guard.apply()
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => mergeDuplicateAccounts())
}
