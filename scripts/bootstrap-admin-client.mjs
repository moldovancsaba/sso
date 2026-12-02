#!/usr/bin/env node
/**
 * Bootstrap SSO Admin OAuth Client
 *
 * WHAT: Creates the internal 'sso-admin-dashboard' OAuth client
 * WHY: Treat SSO Admin as a regular OAuth app with permission-based access
 * HOW: Through the write guard: dry run by default; --apply asks for the database name and
 *      inserts the client. The generated secret is written to an owner-only file
 *      (.sso-admin-dashboard-client-secret.local, or SSO_SECRET_OUT), never to stdout.
 *
 *   node scripts/bootstrap-admin-client.mjs            # dry run
 *   node scripts/bootstrap-admin-client.mjs --apply    # write
 */

import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { isMain, secretFileFor, writeSecretFile } from './lib/scriptCli.mjs'

const ADMIN_CLIENT_ID = 'sso-admin-dashboard'

export async function bootstrapAdminClient({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'bootstrap-admin-client', argv, ...guardOptions })
  try {
    const clientsCollection = guard.db.collection('oauthClients')

    // WHAT: Check if admin client already exists
    // WHY: Prevent duplicate creation
    const existingClient = await clientsCollection.findOne({ client_id: ADMIN_CLIENT_ID })
    if (existingClient) {
      console.log('SSO Admin client already exists; nothing to do')
      console.log(JSON.stringify({ client_id: existingClient.client_id, name: existingClient.name, status: existingClient.status }, null, 2))
      return null
    }

    // WHAT: Cryptographically random secret (the old Math.random one was guessable).
    const clientSecret = crypto.randomBytes(16).toString('hex')
    const hashedSecret = await bcrypt.hash(clientSecret, 12)
    const now = new Date().toISOString()

    // WHAT: Create internal SSO Admin OAuth client
    // WHY: Manage admin access through appPermissions like any other OAuth client
    const adminClient = {
      client_id: ADMIN_CLIENT_ID,
      client_secret: hashedSecret,
      name: 'SSO Admin Dashboard',
      description: 'Internal client for SSO administrative interface',
      internal: true, // Special flag: cannot be deleted via UI
      redirect_uris: [
        'https://sso.doneisbetter.com/admin/callback',
        'http://localhost:3000/admin/callback', // For local development
      ],
      // WHAT: Only scopes that are actually defined in lib/oauth/scopes.mjs.
      // WHY: admin:users / admin:clients / admin:settings / admin:activity were
      //      registered here but never defined as scopes and never read by any
      //      authorization decision. validateScopes() rejects unknown scopes, so
      //      requesting one would have failed with invalid_scope. The admin UI
      //      requests exactly 'openid profile email' (pages/admin/index.js) and its
      //      real authorization comes from an approved sso-admin-dashboard record in
      //      appPermissions, not from a scope.
      allowed_scopes: [
        'openid',
        'profile',
        'email',
      ],
      grant_types: ['authorization_code', 'refresh_token'],
      require_pkce: false,
      status: 'active',
      created_at: now,
      updated_at: now,
    }

    await guard.insertOne('oauthClients', adminClient)
    // WHAT: The secret file is written before the insert, so a failed file write leaves the
    //       database untouched instead of creating a client whose secret nobody has.
    const secretOut = (process.env.SSO_SECRET_OUT ?? process.env.SECRET_OUT) || secretFileFor(ADMIN_CLIENT_ID)
    if (!guard.dryRun) writeSecretFile(secretOut, `SSO_CLIENT_ID=${ADMIN_CLIENT_ID}\nSSO_CLIENT_SECRET=${clientSecret}\n`)
    const report = await guard.apply()
    if (report.mode !== 'apply') return report

    console.log('SSO Admin OAuth client created')
    console.log(JSON.stringify({
      client_id: adminClient.client_id,
      name: adminClient.name,
      internal: adminClient.internal,
      redirect_uris: adminClient.redirect_uris,
      allowed_scopes: adminClient.allowed_scopes,
      status: adminClient.status,
    }, null, 2))
    console.log(`Client secret written to ${secretOut} (mode 600). It cannot be recovered later.`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => bootstrapAdminClient())
}
