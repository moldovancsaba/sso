#!/usr/bin/env node
/**
 * scripts/register-amanoba-client.mjs
 * WHAT: Registers Amanoba as an OAuth client in the SSO system
 * WHY: Amanoba needs to be registered before we can create admin tokens for it
 * HOW: Through the write guard: dry run by default; --apply asks for the database name and
 *      inserts the client. The generated secret goes to .amanoba-client-secret.local (or
 *      SSO_SECRET_OUT), mode 600, never to stdout.
 *
 *   node scripts/register-amanoba-client.mjs            # dry run
 *   node scripts/register-amanoba-client.mjs --apply    # write
 */
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { isMain, secretFileFor, writeSecretFile } from './lib/scriptCli.mjs'

const AMANOBA_CLIENT = {
  client_id: randomUUID(),
  name: 'amanoba',
  description: 'Amanoba Quiz Platform',
  redirect_uris: [
    'https://amanoba.com/api/auth/callback',
    'https://www.amanoba.com/api/auth/callback',
    'http://localhost:3000/api/auth/callback'
  ],
  // WHAT: 'admin' was registered here but is not a defined scope in
  //       lib/oauth/scopes.mjs and is read by no authorization decision, so
  //       validateScopes() would reject any request for it. Removed.
  // WHY:  manage_permissions stays because this client does declare the
  //       client_credentials grant below, which is the only way to obtain it -
  //       it is machine-only and rejected on the interactive /authorize path.
  allowed_scopes: [
    'openid',
    'profile',
    'email',
    'manage_permissions'
  ],
  grant_types: [
    'authorization_code',
    'refresh_token',
    'client_credentials'
  ],
  require_pkce: false,
  status: 'active'
}

export async function registerAmanobaClient({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'register-amanoba-client', argv, ...guardOptions })
  try {
    const existing = await guard.db.collection('oauthClients').findOne({ name: AMANOBA_CLIENT.name })
    if (existing) {
      console.log(`Amanoba client already exists (client_id ${existing.client_id}, status ${existing.status}); nothing to do`)
      return null
    }

    const clientSecret = randomUUID()
    const now = new Date().toISOString()
    const client = { ...AMANOBA_CLIENT, client_secret: await bcrypt.hash(clientSecret, 12), created_at: now, updated_at: now }
    await guard.insertOne('oauthClients', client)

    // Written before the insert, so a failed file write changes nothing in the database.
    const secretOut = (process.env.SSO_SECRET_OUT ?? process.env.SECRET_OUT) || secretFileFor(client.name)
    if (!guard.dryRun) writeSecretFile(secretOut, `SSO_CLIENT_ID=${client.client_id}\nSSO_CLIENT_SECRET=${clientSecret}\n`)
    const report = await guard.apply()
    if (report.mode === 'apply') {
      console.log(`Amanoba OAuth client registered: client_id ${client.client_id}`)
      console.log(`Scopes: ${client.allowed_scopes.join(', ')}; grants: ${client.grant_types.join(', ')}`)
      console.log(`Secret written to ${secretOut} (mode 600). Move it into Amanoba's environment, then delete the file.`)
    }
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => registerAmanobaClient())
}
