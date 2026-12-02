#!/usr/bin/env node
/**
 * Grant user access to an application
 *
 * WHAT: Approves a user's appPermissions record for one OAuth client, creating it if missing.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, and verifies. The client id is required (it used to default
 *      to one hardcoded app).
 *
 *   node scripts/grant-app-access.mjs <userEmail> <clientId> [role]            # dry run
 *   node scripts/grant-app-access.mjs <userEmail> <clientId> [role] --apply    # write
 */

import { randomUUID } from 'node:crypto'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, positionals, requireArg, requireEmail } from './lib/scriptCli.mjs'

const USAGE = 'usage: node scripts/grant-app-access.mjs <userEmail> <clientId> [role] [--apply]'

export async function grantAppAccess({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const args = positionals(argv)
  const userEmail = requireEmail(args[0], USAGE)
  const clientId = requireArg(args[1], USAGE)
  const role = (args[2] || 'admin').trim()

  const guard = await openWriteGuard({ script: 'grant-app-access', argv, ...guardOptions })
  try {
    const user = await guard.db.collection('publicUsers').findOne({ email: userEmail })
    if (!user) throw new GuardError(`user not found: ${userEmail}`, 1, 'not_found')
    const client = await guard.db.collection('oauthClients').findOne({ client_id: clientId })
    if (!client) throw new GuardError(`OAuth client not found: ${clientId}`, 1, 'not_found')
    console.log(`user ${user.id} (${user.email}) -> ${client.name} (${client.client_id}) as ${role}`)

    const now = new Date().toISOString()
    const grant = { hasAccess: true, status: 'approved', role, grantedAt: now, grantedBy: 'admin-script', updatedAt: now }
    const existing = await guard.db.collection('appPermissions').findOne({ userId: user.id, clientId })
    if (existing) {
      console.log(`existing record: status ${existing.status}, role ${existing.role}, hasAccess ${existing.hasAccess}`)
      await guard.plan({ collection: 'appPermissions', filter: { _id: existing._id }, update: { $set: grant } })
    } else {
      await guard.insertOne('appPermissions', {
        id: randomUUID(),
        userId: user.id,
        clientId,
        appName: client.name,
        requestedAt: now,
        createdAt: now,
        lastAccessedAt: null,
        ...grant,
      })
    }
    const report = await guard.apply()
    if (report.mode === 'apply') console.log(`${user.email} can now access ${client.name}`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => grantAppAccess())
}
