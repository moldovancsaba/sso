#!/usr/bin/env node
/**
 * WHAT: Create or update the production launchmass OAuth client.
 * WHY: Production launchmass authenticates with a fixed client id that must exist in SSO with
 *      the right redirect URIs and scopes.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, and verifies. The client id is an argument (it used to be
 *      hardcoded). On create, the secret from SSO_LAUNCHMASS_CLIENT_SECRET is stored
 *      bcrypt-hashed, the format lib/oauth/clients.mjs verifyClient compares against (it used
 *      to be stored in plain text, which verifyClient can never match).
 *
 *   node scripts/add-launchmass-prod-client.mjs --client-id=<launchmass client id>            # dry run
 *   SSO_LAUNCHMASS_CLIENT_SECRET=... node scripts/add-launchmass-prod-client.mjs --client-id=<id> --apply
 */
import bcrypt from 'bcryptjs'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { argValue, isMain, loadLocalEnv, requireArg } from './lib/scriptCli.mjs'

const CLIENT_FIELDS = {
  name: 'launchmass',
  appName: 'launchmass',
  status: 'active',
  redirect_uris: [
    'https://launchmass.doneisbetter.com/api/oauth/callback',
    'https://launchmass.doneisbetter.com/auth/callback',
  ],
  allowed_scopes: ['openid', 'profile', 'email', 'offline_access'],
  require_pkce: false,
}

export async function addLaunchmassProdClient({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const clientId = requireArg(argValue(argv, 'client-id'), 'usage: node scripts/add-launchmass-prod-client.mjs --client-id=<launchmass client id> [--apply]')
  const guard = await openWriteGuard({ script: 'add-launchmass-prod-client', argv, ...guardOptions })
  try {
    loadLocalEnv()
    const now = new Date().toISOString()
    const existing = await guard.db.collection('oauthClients').findOne({ client_id: clientId })
    if (existing) {
      console.log(`client ${clientId} exists; updating its settings`)
      await guard.plan({ collection: 'oauthClients', filter: { _id: existing._id }, update: { $set: { ...CLIENT_FIELDS, updatedAt: now } } })
    } else {
      const secret = (process.env.SSO_LAUNCHMASS_CLIENT_SECRET ?? process.env.LAUNCHMASS_CLIENT_SECRET)
      if (!secret) throw new GuardError('SSO_LAUNCHMASS_CLIENT_SECRET must be set before creating the client', 2, 'usage')
      await guard.insertOne('oauthClients', { client_id: clientId, client_secret: await bcrypt.hash(secret, 12), ...CLIENT_FIELDS, createdAt: now, updatedAt: now })
    }
    return await guard.apply()
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => addLaunchmassProdClient())
}
