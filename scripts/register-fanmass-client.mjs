#!/usr/bin/env node

/**
 * WHAT: Register fanmass as a public OAuth2/OIDC (PKCE) client in SSO
 * WHY: fanmass had no login system at all -- a single shared FANMASS_API_KEY
 *      anyone holding it could use. This registers it on the same identity
 *      provider messmass/camera/launchmass already use, so an operator gets
 *      one login instead of a pasted shared key. See
 *      SSO_EMAIL_UNIFICATION_PLAN.md Phase 3 and fanmass's
 *      services/sso_oauth.py + services/operator_sessions.py.
 * HOW: registerClient() from lib/oauth/clients.mjs.
 *
 * Public client (require_pkce: true, token_endpoint_auth_method: 'none'):
 * fanmass is a local-first Python/FastAPI tool run by an operator, not a
 * server with the same "never touches the browser" guarantee as messmass's
 * Next.js deployment -- PKCE is the simpler, equally secure choice, matching
 * camera's registration (also public+PKCE).
 *
 * Runs through the write guard: a dry run unless --apply; --apply shows the target host and
 * database and asks for the database name before registering.
 *
 *   node scripts/register-fanmass-client.mjs            # dry run
 *   node scripts/register-fanmass-client.mjs --apply    # register
 *
 * Idempotent: exits early if a client named "fanmass" already exists.
 */

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain } from './lib/scriptCli.mjs'
import { registerClient } from '../lib/oauth/clients.mjs'

export async function main({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'register-fanmass-client', argv, ...guardOptions })
  try {
    return await register(guard)
  } finally {
    await guard.close()
  }
}

async function register(guard) {
  const existing = await guard.db.collection('oauthClients').findOne({ name: 'fanmass' })
  if (existing) {
    console.log('fanmass client already exists; nothing to do')
    console.log(`  client_id: ${existing.client_id}`)
    console.log(`  redirect_uris: ${(existing.redirect_uris || []).join(', ')}`)
    return null
  }

  const owner = await guard.db.collection('users').findOne({ role: { $in: ['admin', 'super-admin', 'superadmin'] } })
  if (!owner) throw new GuardError('No admin user found in SSO to own this client. Create one first.', 1, 'not_found')

  const spec = {
    name: 'fanmass',
    description: 'fanmass image analytics dashboard',
    redirect_uris: [
      'http://127.0.0.1:8787/auth/callback',
      'http://localhost:8787/auth/callback',
      // Add the operator's real fanmass URL(s) here once known -- fanmass is
      // local-first (run per-operator machine or a fixed ops host), unlike
      // messmass/camera which have one fixed Vercel domain.
    ],
    allowed_scopes: ['openid', 'profile', 'email'],
    grant_types: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_method: 'none',
    require_pkce: true,
    owner_user_id: owner.id,
  }

  if (guard.dryRun) {
    console.log(`oauthClients: would register 'fanmass' (redirect URIs: ${spec.redirect_uris.join(', ')}; owner ${owner.id})`)
    return guard.apply()
  }

  const { client: newClient } = await registerClient(spec)
  console.log('fanmass OAuth client registered: SSO_CLIENT_ID=' + newClient.client_id)
  console.log('Public client -- no secret. Set SSO_BASE_URL + SSO_CLIENT_ID in fanmass')
  console.log('(.config/settings.json ssoBaseUrl/ssoClientId, or env vars).')
  console.log('Add any additional real redirect URIs via the admin UI before relying on them.')
  return newClient
}

if (isMain(import.meta.url)) {
  runGuarded(() => main())
}
