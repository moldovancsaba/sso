#!/usr/bin/env node

/**
 * scripts/migrations/2025-01-13-multi-app-permissions.mjs
 *
 * WHAT: Historical migration that introduced the multi-app permission architecture
 * WHY: Captured the original setup of SSO superadmin flags and app names on OAuth clients
 * HOW: Through the write guard (dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, and verifies):
 *   1. isSsoSuperadmin: false on publicUsers without the field, true on the named accounts
 *   2. appName on the named OAuth clients, null on the rest without the field
 *   3. the isSsoSuperadmin index
 * The accounts and the client-to-app mapping are arguments; they used to be hardcoded. The
 * appPermissions and appAccessLogs indexes are created by lib/appPermissions.mjs and
 * lib/appAccessLogs.mjs at runtime (this migration used to insert a dummy access-log entry to
 * trigger that; it no longer does).
 *
 *   node scripts/migrations/2025-01-13-multi-app-permissions.mjs \
 *     --superadmin=<e-mail> [--superadmin=<e-mail> ...] [--app=<client_id>:<app name> ...] [--apply]
 */

import { openWriteGuard, runGuarded, GuardError } from '../lib/writeGuard.mjs'
import { argValues, ensureIndex, isMain } from '../lib/scriptCli.mjs'

export async function migrate({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const superadmins = argValues(argv, 'superadmin').map((e) => e.trim().toLowerCase()).filter(Boolean)
  const apps = argValues(argv, 'app').map((pair) => {
    const i = pair.lastIndexOf(':')
    if (i <= 0 || i === pair.length - 1) throw new GuardError(`--app expects <client_id>:<app name>, got ${pair}`, 2, 'usage')
    return [pair.slice(0, i), pair.slice(i + 1)]
  })
  if (superadmins.length === 0 && apps.length === 0) {
    throw new GuardError('usage: --superadmin=<e-mail> [...] and/or --app=<client_id>:<app name> [...] [--apply]', 2, 'usage')
  }

  const guard = await openWriteGuard({ script: 'migration-2025-01-13-multi-app-permissions', argv, ...guardOptions })
  try {
    const now = new Date().toISOString()

    // Step 1. The two plans never touch the same document (a document in two plans of one run
    // would fail the guard's verify).
    await guard.plan({
      collection: 'publicUsers',
      filter: { isSsoSuperadmin: { $exists: false }, email: { $nin: superadmins } },
      update: { $set: { isSsoSuperadmin: false } },
    })
    if (superadmins.length > 0) {
      await guard.plan({
        collection: 'publicUsers',
        filter: { email: { $in: superadmins } },
        update: { $set: { isSsoSuperadmin: true, updatedAt: now } },
      })
    }

    // Step 2.
    for (const [clientId, appName] of apps) {
      await guard.plan({ collection: 'oauthClients', filter: { client_id: clientId }, update: { $set: { appName, updatedAt: now } } })
    }
    await guard.plan({
      collection: 'oauthClients',
      filter: { appName: { $exists: false }, client_id: { $nin: apps.map(([id]) => id) } },
      update: { $set: { appName: null } },
    })

    const report = await guard.apply()
    // Step 3.
    await ensureIndex(guard, 'publicUsers', { isSsoSuperadmin: 1 })
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => migrate())
}
