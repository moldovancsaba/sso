#!/usr/bin/env node

/**
 * WHAT: Historical migration that grants accounts flagged isSsoSuperadmin access to Launchmass
 * WHY: Preserved to document and reproduce the pre-canonical permission bootstrap; it writes the
 *      then-current values (status 'active', role 'superadmin'), not today's canonical ones.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, and verifies. The Launchmass client id is an argument (it used
 *      to be hardcoded).
 *
 *   node scripts/migrations/2025-01-14-grant-superadmin-launchmass-access.mjs --client-id=<launchmass client id>            # dry run
 *   node scripts/migrations/2025-01-14-grant-superadmin-launchmass-access.mjs --client-id=<launchmass client id> --apply    # write
 */

import { openWriteGuard, runGuarded } from '../lib/writeGuard.mjs'
import { argValue, isMain, requireArg } from '../lib/scriptCli.mjs'

export async function migrate({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const clientId = requireArg(argValue(argv, 'client-id'), 'usage: --client-id=<launchmass client id> [--apply]')
  const guard = await openWriteGuard({ script: 'migration-2025-01-14-launchmass-superadmin', argv, ...guardOptions })
  try {
    const db = guard.db
    const superadmins = [
      ...(await db.collection('publicUsers').find({ isSsoSuperadmin: true }).toArray()),
      ...(await db.collection('users').find({ isSsoSuperadmin: true }).toArray()),
    ]
    console.log(`${superadmins.length} account(s) flagged isSsoSuperadmin`)

    const now = new Date().toISOString()
    const planned = new Set()
    for (const superadmin of superadmins) {
      if (!superadmin.id || planned.has(superadmin.id)) continue
      planned.add(superadmin.id)
      const existing = await db.collection('appPermissions').findOne({ userId: superadmin.id, clientId })
      if (existing) {
        if (existing.status === 'active' && existing.role === 'superadmin' && existing.hasAccess) continue
        await guard.plan({
          collection: 'appPermissions',
          filter: { _id: existing._id },
          update: { $set: { hasAccess: true, status: 'active', role: 'superadmin', grantedAt: existing.grantedAt || now, grantedBy: 'migration-2025-01-14', updatedAt: now } },
        })
        continue
      }
      await guard.insertOne('appPermissions', {
        userId: superadmin.id,
        clientId,
        appName: 'launchmass',
        hasAccess: true,
        status: 'active',
        role: 'superadmin',
        requestedAt: now,
        grantedAt: now,
        grantedBy: 'migration-2025-01-14',
        revokedAt: null,
        revokedBy: null,
        lastAccessedAt: null,
        createdAt: now,
        updatedAt: now,
      })
    }
    return await guard.apply()
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => migrate())
}
