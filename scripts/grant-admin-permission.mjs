#!/usr/bin/env node
/**
 * Grant Admin Permission
 *
 * WHAT: Grants sso-admin-dashboard access to a user (approved, role admin).
 * WHY: Users need an approved appPermissions record to open the admin panel.
 * HOW: Find the user by e-mail; through the write guard, $set the existing permission or insert
 *      a new one. Dry run by default; --apply asks for the database name, backs up, writes and
 *      verifies.
 *
 *   SSO_EMAIL=<email> node scripts/grant-admin-permission.mjs            # dry run
 *   SSO_EMAIL=<email> node scripts/grant-admin-permission.mjs --apply    # write
 *   node scripts/grant-admin-permission.mjs --email=<email> [--apply]
 */

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { argValue, isMain, planUpsert, requireEmail } from './lib/scriptCli.mjs'

const ADMIN_CLIENT_ID = 'sso-admin-dashboard'

export async function grantAdminPermission({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const email = requireEmail(argValue(argv, 'email') ?? (process.env.SSO_EMAIL ?? process.env.EMAIL), 'usage: SSO_EMAIL=<email> node scripts/grant-admin-permission.mjs [--apply]')
  const guard = await openWriteGuard({ script: 'grant-admin-permission', argv, ...guardOptions })
  try {
    const user = await guard.db.collection('publicUsers').findOne({ email })
    if (!user) throw new GuardError(`user not found: ${email}`, 1, 'not_found')
    console.log(`user ${user.id} (${user.email})`)

    const filter = { userId: user.id, clientId: ADMIN_CLIENT_ID }
    const existing = await guard.db.collection('appPermissions').findOne(filter)
    if (existing?.hasAccess && existing.status === 'approved') {
      console.log('already has active admin permission; nothing to do')
      return null
    }

    const now = new Date().toISOString()
    await planUpsert(guard, {
      collection: 'appPermissions',
      filter,
      set: { hasAccess: true, role: 'admin', status: 'approved', grantedAt: now, grantedBy: 'system-script', updatedAt: now },
      insert: { ...filter, createdAt: now, revokedAt: null, revokedBy: null },
    })
    const report = await guard.apply()
    if (report.mode === 'apply') console.log(`${user.email} can now access the admin dashboard`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => grantAdminPermission())
}
