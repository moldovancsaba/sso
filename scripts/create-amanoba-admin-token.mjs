#!/usr/bin/env node
/**
 * scripts/create-amanoba-admin-token.mjs
 * WHAT: Creates (or reuses) an automation user, grants it admin on the Amanoba OAuth client,
 *       and issues a one-year access token for Amanoba quiz automation.
 * WHY: Quiz-item QA automation needs admin access to GET /api/admin/questions. To be retired by
 *      a machine client (audit plan P1-26); until then it runs through the write guard.
 * HOW: Through the write guard: dry run by default (plans the user and permission writes and
 *      mints nothing); --apply asks for the database name, writes with a backup, verifies, and
 *      only then mints the token. The automation identity and the client are arguments.
 *
 *   node scripts/create-amanoba-admin-token.mjs --email=<automation e-mail> --client=<client name or id>            # dry run
 *   node scripts/create-amanoba-admin-token.mjs --email=<automation e-mail> --client=<client name or id> --apply    # write + token
 */
import { randomUUID } from 'node:crypto'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { argValue, isMain, loadLocalEnv, planUpsert, requireArg, requireEmail } from './lib/scriptCli.mjs'
import { generateAccessToken } from '../lib/oauth/tokens.mjs'

const USAGE = 'usage: node scripts/create-amanoba-admin-token.mjs --email=<automation e-mail> --client=<client name or id> [--name="<display name>"] [--apply]'

export async function createAmanobaAdminToken({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const email = requireEmail(argValue(argv, 'email'), USAGE)
  const clientRef = requireArg(argValue(argv, 'client'), USAGE)
  const name = argValue(argv, 'name') || 'Quiz Item QA Automation'

  const guard = await openWriteGuard({ script: 'create-amanoba-admin-token', argv, ...guardOptions })
  try {
    loadLocalEnv() // token signing keys
    const client = await guard.db.collection('oauthClients').findOne({ $or: [{ client_id: clientRef }, { name: clientRef }] })
    if (!client) throw new GuardError(`OAuth client not found: ${clientRef} (register it with scripts/register-amanoba-client.mjs)`, 1, 'not_found')
    console.log(`client ${client.name} (${client.client_id})`)

    const now = new Date().toISOString()
    let user = await guard.db.collection('publicUsers').findOne({ email })
    if (user) {
      console.log(`existing user ${user.id}`)
    } else {
      user = { id: randomUUID(), email, name, role: 'admin', status: 'active', emailVerified: true, createdAt: now, updatedAt: now }
      await guard.insertOne('publicUsers', user)
    }

    await planUpsert(guard, {
      collection: 'appPermissions',
      filter: { userId: user.id, clientId: client.client_id },
      set: { appName: client.name, hasAccess: true, role: 'admin', status: 'approved', grantedAt: now, grantedBy: 'automation-script', updatedAt: now },
      insert: { userId: user.id, clientId: client.client_id },
    })

    const report = await guard.apply()
    if (report.mode !== 'apply') {
      console.log('No token minted in a dry run.')
      return report
    }

    const tokenResult = await generateAccessToken({
      userId: user.id,
      clientId: client.client_id,
      scope: 'openid profile email admin manage_permissions',
      expiresIn: 365 * 24 * 60 * 60, // 1 year
    })
    console.log(`User ${user.email} (${user.id}); token jti ${tokenResult.jti}, expires ${tokenResult.expiresAt}`)
    console.log('Access token (store it as SSO_QUIZ_ITEM_ADMIN_TOKEN in the automation environment; it is shown once):')
    console.log(tokenResult.token)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => createAmanobaAdminToken())
}
