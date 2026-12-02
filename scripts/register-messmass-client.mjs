#!/usr/bin/env node

/**
 * WHAT: Register messmass as a confidential OAuth2/OIDC client in SSO
 * WHY: messmass previously only used SSO's token-validate endpoint (a shortcut
 *      that required a pre-existing local account); it now runs the same real
 *      Authorization Code flow camera/launchmass already use. See
 *      SSO_EMAIL_UNIFICATION_PLAN.md and messmass's
 *      lib/auth/{ssoOAuth,ssoPermissions}.ts.
 * HOW: registerClient() from lib/oauth/clients.mjs -- same helper the admin API
 *      (pages/api/admin/oauth-clients) uses, not a raw collection insert.
 *
 * Runs through the write guard: a dry run unless --apply; --apply shows the target host and
 * database and asks for the database name before registering.
 *
 *   node scripts/register-messmass-client.mjs            # dry run
 *   node scripts/register-messmass-client.mjs --apply    # register
 *
 * Idempotent: exits early if a client named "messmass" already exists.
 */

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, secretFileFor, writeSecretFile } from './lib/scriptCli.mjs'
import { registerClient } from '../lib/oauth/clients.mjs'

export async function main({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'register-messmass-client', argv, ...guardOptions })
  try {
    return await register(guard)
  } finally {
    await guard.close()
  }
}

async function register(guard) {
  const existing = await guard.db.collection('oauthClients').findOne({ name: 'messmass' })
  if (existing) {
    console.log('messmass client already exists; nothing to do')
    console.log(`  client_id: ${existing.client_id}`)
    console.log(`  redirect_uris: ${(existing.redirect_uris || []).join(', ')}`)
    console.log('  (client_secret is hashed and not shown; rotate it with scripts/regenerate-client-secret.mjs if it was lost)')
    return null
  }

  const owner = await guard.db.collection('users').findOne({ role: { $in: ['admin', 'super-admin', 'superadmin'] } })
  if (!owner) throw new GuardError('No admin user found in SSO to own this client. Create one first.', 1, 'not_found')

  const spec = {
    name: 'messmass',
    description: 'messmass event analytics platform',
    redirect_uris: [
      'http://localhost:3001/api/auth/sso/callback',
      'https://messmass.com/api/auth/sso/callback',
      'https://www.messmass.com/api/auth/sso/callback',
      'https://messmass.doneisbetter.com/api/auth/sso/callback',
    ],
    allowed_scopes: ['openid', 'profile', 'email'],
    grant_types: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_method: 'client_secret_post',
    require_pkce: false, // confidential client: server-side token exchange only
    owner_user_id: owner.id,
    homepage_uri: 'https://messmass.com',
  }

  if (guard.dryRun) {
    console.log(`oauthClients: would register 'messmass' (redirect URIs: ${spec.redirect_uris.join(', ')}; owner ${owner.id})`)
    return guard.apply()
  }

  const { client: newClient, client_secret } = await registerClient(spec)
  // Written to an owner-only file, never to stdout (it used to be printed).
  const secretOut = (process.env.SSO_SECRET_OUT ?? process.env.SECRET_OUT) || secretFileFor('messmass')
  writeSecretFile(secretOut, `SSO_CLIENT_ID=${newClient.client_id}\nSSO_CLIENT_SECRET=${client_secret}\n`)
  console.log('messmass OAuth client registered: SSO_CLIENT_ID=' + newClient.client_id)
  console.log(`Secret written to ${secretOut} (mode 600). Copy it into messmass's env (Vercel + local),`)
  console.log('then delete the file; it cannot be retrieved again.')
  return newClient
}

if (isMain(import.meta.url)) {
  runGuarded(() => main())
}
