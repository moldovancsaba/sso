#!/usr/bin/env node
/**
 * Set Owner for All Clients Script
 *
 * WHAT: Gives one user role 'owner' (approved) on every OAuth client.
 * WHY: Ensure the owner has full access to all applications.
 * HOW: Through the write guard: for each client, $set the existing permission or insert a new
 *      one. Dry run by default; --apply asks for the database name, backs up, writes and
 *      verifies. The e-mail address is an argument (it used to be hardcoded).
 *
 *   node scripts/set-owner-all-clients.mjs --email=<owner e-mail>            # dry run
 *   node scripts/set-owner-all-clients.mjs --email=<owner e-mail> --apply    # write
 */

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { argValue, isMain, planUpsert, requireEmail } from './lib/scriptCli.mjs'

export async function setOwnerAllClients({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const ownerEmail = requireEmail(argValue(argv, 'email'), 'usage: node scripts/set-owner-all-clients.mjs --email=<owner e-mail> [--apply]')
  const guard = await openWriteGuard({ script: 'set-owner-all-clients', argv, ...guardOptions })
  try {
    const user = await guard.db.collection('publicUsers').findOne({ email: ownerEmail })
    if (!user) throw new GuardError(`user not found: ${ownerEmail}`, 1, 'not_found')
    console.log(`owner ${user.id} (${user.email})`)

    const clients = await guard.db.collection('oauthClients').find({}).toArray()
    console.log(`${clients.length} OAuth client(s)`)
    const now = new Date().toISOString()
    for (const client of clients) {
      if (!client.client_id) {
        console.log(`  ${client.name}: skipped (no client_id)`)
        continue
      }
      const action = await planUpsert(guard, {
        collection: 'appPermissions',
        filter: { userId: user.id, clientId: client.client_id },
        set: { role: 'owner', status: 'approved', hasAccess: true, grantedAt: now, grantedBy: 'system-migration', updatedAt: now },
        insert: {
          userId: user.id,
          clientId: client.client_id,
          appName: client.name,
          requestedAt: now,
          createdAt: now,
          revokedAt: null,
          revokedBy: null,
          lastAccessedAt: null,
        },
      })
      console.log(`  ${client.name} (${client.client_id}): ${action}`)
    }
    return await guard.apply()
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => setOwnerAllClients())
}
