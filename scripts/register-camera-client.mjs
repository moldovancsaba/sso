#!/usr/bin/env node
/**
 * WHAT: Register the Camera OAuth client in SSO, or add the missing redirect URIs to it.
 * WHY: Camera (fancamera.vercel.app) authenticates users via SSO as a public PKCE client.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, and verifies. The client id is an argument (it used to be
 *      hardcoded). A public client has no usable secret; a random one is stored hashed only
 *      because the record shape expects the field.
 *
 *   node scripts/register-camera-client.mjs --client-id=<camera client id>            # dry run
 *   node scripts/register-camera-client.mjs --client-id=<camera client id> --apply    # write
 */
import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { argValue, isMain, requireArg } from './lib/scriptCli.mjs'

const REDIRECT_URIS = [
  'http://localhost:3000/api/auth/callback',
  'https://fancamera.vercel.app/api/auth/callback',
]

export async function registerCameraClient({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const clientId = requireArg(argValue(argv, 'client-id'), 'usage: node scripts/register-camera-client.mjs --client-id=<camera client id> [--apply]')
  const guard = await openWriteGuard({ script: 'register-camera-client', argv, ...guardOptions })
  try {
    const oauthClients = guard.db.collection('oauthClients')
    const now = new Date().toISOString()
    const existing = await oauthClients.findOne({ client_id: clientId })

    if (existing) {
      console.log(`client exists: ${existing.name} (${existing.client_id}), status ${existing.status}`)
      const current = existing.redirect_uris || []
      const updated = [...new Set([...current, ...REDIRECT_URIS])]
      if (updated.length === current.length) {
        console.log('redirect URIs already complete; nothing to do')
        return null
      }
      await guard.plan({ collection: 'oauthClients', filter: { _id: existing._id }, update: { $set: { redirect_uris: updated, updated_at: now } } })
      return await guard.apply()
    }

    // Owner: the first admin user (legacy super-admin values still tolerated).
    const owner = await guard.db.collection('users').findOne({ role: { $in: ['admin', 'super-admin'] } })
    if (!owner) throw new GuardError('no admin user found to own the client; create one first', 1, 'not_found')

    await guard.insertOne('oauthClients', {
      client_id: clientId,
      client_secret: await bcrypt.hash(randomBytes(24).toString('hex'), 12),
      name: 'Camera',
      description: 'Camera web application for photo management',
      redirect_uris: REDIRECT_URIS,
      allowed_scopes: ['openid', 'profile', 'email'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none', // Public client (no secret required)
      require_pkce: true, // PKCE is required for public clients
      status: 'active',
      owner_user_id: owner.id,
      logo_uri: null,
      homepage_uri: 'https://fancamera.vercel.app',
      created_at: now,
      updated_at: now,
    })
    const report = await guard.apply()
    if (report.mode === 'apply') console.log(`Camera OAuth client registered (${clientId}); public client, PKCE required`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => registerCameraClient())
}
