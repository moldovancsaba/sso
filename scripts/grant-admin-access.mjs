#!/usr/bin/env node
/**
 * Grant Admin Access Script
 *
 * WHAT: Grants admin access to a public user through an appPermissions record for
 *       'sso-admin-dashboard'.
 * WHY: Bootstrap an admin in the unified admin system.
 * HOW: Find the user by e-mail; through the write guard, set the existing permission to
 *      approved admin, or insert a new one. Dry run by default; --apply asks for the database
 *      name, backs up the touched fields, writes, and verifies.
 *
 * Usage:
 *   node scripts/grant-admin-access.mjs <email> [admin|super-admin]          # dry run
 *   node scripts/grant-admin-access.mjs <email> [admin|super-admin] --apply  # write
 *   SSO_ADMIN_EMAIL=<email> node scripts/grant-admin-access.mjs [--apply]
 *
 * `admin` is the canonical role; `super-admin` is accepted as a legacy input and stored as admin.
 */

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, positionals, requireEmail } from './lib/scriptCli.mjs'

const ADMIN_CLIENT_ID = 'sso-admin-dashboard'
const USAGE = 'usage: node scripts/grant-admin-access.mjs <email> [admin] [--apply]  (or SSO_ADMIN_EMAIL=<email>)'

export async function grantAdminAccess({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const args = positionals(argv)
  const email = requireEmail((process.env.SSO_ADMIN_EMAIL ?? process.env.ADMIN_EMAIL) || args[0], USAGE)
  const requestedRole = (args[1] || 'admin').trim().toLowerCase()
  const role = requestedRole === 'super-admin' ? 'admin' : requestedRole
  if (role !== 'admin') throw new GuardError(`invalid role "${requestedRole}"; must be "admin"`, 2, 'usage')

  const guard = await openWriteGuard({ script: 'grant-admin-access', argv, ...guardOptions })
  try {
    const user = await guard.db.collection('publicUsers').findOne({ email })
    if (!user) {
      throw new GuardError(`no public user with e-mail ${email}; the user must sign in to SSO once first`, 1, 'not_found')
    }
    console.log(`user ${user.id} (${user.email}), status ${user.status}`)

    const permissions = guard.db.collection('appPermissions')
    const existing = await permissions.findOne({ userId: user.id, clientId: ADMIN_CLIENT_ID })
    const grant = {
      hasAccess: true,
      role,
      status: 'approved',
      grantedAt: new Date().toISOString(),
      grantedBy: null, // Bootstrap grant (no granter)
      revokedAt: null,
      revokedBy: null,
    }

    if (existing) {
      if (existing.status === 'approved' && existing.hasAccess) {
        console.log(`already approved (${existing.role}); nothing to do`)
        return null
      }
      await guard.plan({ collection: 'appPermissions', filter: { _id: existing._id }, update: { $set: grant } })
    } else {
      await guard.insertOne('appPermissions', { userId: user.id, clientId: ADMIN_CLIENT_ID, ...grant })
    }

    const report = await guard.apply()
    if (report.mode === 'apply') console.log(`${role} access to ${ADMIN_CLIENT_ID} granted to ${user.email}`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => grantAdminAccess())
}
