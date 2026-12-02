#!/usr/bin/env node
/**
 * Register the try-on OAuth client.
 *
 * WHAT: Creates a confidential machine-to-machine client for `try-on`.
 * WHY:  try-on's own users do not authenticate through SSO. It needs to call other
 *       services that are SSO-protected, which is what the client_credentials grant
 *       exists for. It had no OAuth client registered at all, so it could not reach
 *       those services.
 *
 * Machine-only by construction:
 *  - grant_types is client_credentials alone. No authorization_code, because there is no
 *    human login and no browser redirect in this flow.
 *  - redirect_uris is empty, for the same reason.
 *  - allowed_scopes is manage_permissions only. That scope is machine-only in
 *    lib/oauth/scopes.mjs and is rejected on /authorize by design.
 *
 * The generated secret is stored bcrypt-hashed and cannot be recovered afterwards. This
 * script writes it to a file rather than printing it, so it does not land in terminal
 * scrollback or CI logs. Move it into try-on's environment and delete the file. If it is
 * lost, rotate with scripts/regenerate-client-secret.mjs rather than re-registering.
 *
 * Runs through the write guard: a dry run unless --apply; --apply shows the target host and
 * database and asks for the database name before registering.
 *
 *   node scripts/register-try-on-client.mjs            # dry run
 *   node scripts/register-try-on-client.mjs --apply    # register
 */

import { writeFileSync, chmodSync } from 'fs'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, loadLocalEnv } from './lib/scriptCli.mjs'
import { registerClient, getClient } from '../lib/oauth/clients.mjs'

const CLIENT_NAME = 'try-on'
const SECRET_OUT = (process.env.SSO_SECRET_OUT ?? process.env.SECRET_OUT) || '.try-on-client-secret.local'

export async function main({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'register-try-on-client', argv, ...guardOptions })
  try {
    return await register(guard)
  } finally {
    await guard.close()
  }
}

async function register(guard) {
  loadLocalEnv()

  // WHAT: Refuse to create a second registration for the same product.
  // WHY: Duplicate clients mean two live secrets for one service, and revoking one would
  //      leave the other working - a silent gap when withdrawing access.
  const db = guard.db
  const existing = await db.collection('oauthClients').findOne({ name: CLIENT_NAME })

  if (existing) {
    console.log(`A client named '${CLIENT_NAME}' already exists (client_id ${existing.client_id}).`)
    console.log('Grants:', (existing.grant_types || []).join(', ') || 'none')
    console.log('Scopes:', (existing.allowed_scopes || []).join(', ') || 'none')
    console.log('\nNothing created. To rotate its secret use scripts/regenerate-client-secret.mjs;')
    console.log('to adjust its grants use scripts/enable-m2m-clients.mjs.')
    return null
  }

  // WHAT: Every client record needs an owning admin user.
  // WHY: registerClient rejects a client with no owner_user_id, and the field is what
  //      ties a machine credential back to a human accountable for it. Matches the
  //      lookup used by the other registration scripts in this directory.
  const owner = await db.collection('users').findOne({
    role: { $in: ['admin', 'super-admin', 'superadmin'] },
  })
  if (!owner) throw new GuardError('No admin user found in SSO to own this client. Create one first.', 1, 'not_found')

  if (guard.dryRun) {
    console.log(`oauthClients: would register '${CLIENT_NAME}' (grants: client_credentials; scopes: manage_permissions; owner ${owner.id}); the secret would go to ${SECRET_OUT}`)
    return guard.apply()
  }

  const { client, client_secret } = await registerClient({
    name: CLIENT_NAME,
    description: 'Machine client for try-on to call SSO-protected services. No user login.',
    redirect_uris: [],
    allowed_scopes: ['manage_permissions'],
    grant_types: ['client_credentials'],
    owner_user_id: owner.id,
  })

  // WHAT: Write the secret to an owner-only file instead of stdout.
  // WHY: Printing it puts a live credential into terminal history and any log capture.
  //      .gitignore already covers dotfiles of this shape via the .env* rule pattern;
  //      verify before committing anything from the repo root.
  writeFileSync(SECRET_OUT, `SSO_CLIENT_ID=${client.client_id}\nSSO_CLIENT_SECRET=${client_secret}\n`, { mode: 0o600 })
  chmodSync(SECRET_OUT, 0o600)

  console.log('Registered:', client.name)
  console.log('client_id :', client.client_id)
  console.log('grants    :', client.grant_types.join(', '))
  console.log('scopes    :', client.allowed_scopes.join(', '))
  console.log(`\nSecret written to ${SECRET_OUT} (mode 600). Move it into try-on's`)
  console.log('environment, then delete the file. It cannot be recovered later.')
  console.log('\nRequest a token with:')
  console.log('  POST https://sso.doneisbetter.com/api/oauth/token')
  console.log('  {"grant_type":"client_credentials","client_id":"...","client_secret":"...","scope":"manage_permissions"}')
  console.log('\nSend credentials in the body. The token endpoint does not read HTTP Basic.')

  const check = await getClient(client.client_id)
  console.log('\nverified in database:', !!check && check.status === 'active')
}

if (isMain(import.meta.url)) {
  runGuarded(() => main())
}
