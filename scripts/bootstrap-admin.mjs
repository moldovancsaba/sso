#!/usr/bin/env node
/**
 * scripts/bootstrap-admin.mjs
 * WHAT: Creates or updates a legacy admin user (users collection) with a 32-hex access token.
 * WHY: One-time bootstrap of the first admin. The token is stored bcrypt-hashed (the format
 *      lib/users.mjs verifyAdminPassword expects); it used to be stored in plain text.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs
 *      up the touched fields, writes, and verifies. The e-mail address is an argument; no
 *      identity is hardcoded here.
 *
 *   SSO_NEW_ADMIN_TOKEN=<32-hex> node scripts/bootstrap-admin.mjs --email=<admin e-mail>          # dry run
 *   SSO_NEW_ADMIN_TOKEN=<32-hex> node scripts/bootstrap-admin.mjs --email=<admin e-mail> --apply  # write
 *   (SSO_ADMIN_EMAIL=<e-mail> works instead of --email)
 *
 * Never prints the token or the URI.
 */
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { argValue, ensureIndex, isMain, loadLocalEnv, planUpsert, requireEmail } from './lib/scriptCli.mjs'
import { hashAdminPassword } from '../lib/users.mjs'

export async function bootstrapAdmin({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'bootstrap-admin', argv, ...guardOptions })
  try {
    loadLocalEnv()
    const email = requireEmail(argValue(argv, 'email') ?? (process.env.SSO_ADMIN_EMAIL ?? process.env.ADMIN_EMAIL), 'usage: --email=<admin e-mail> (or SSO_ADMIN_EMAIL)')
    const token = ((process.env.SSO_NEW_ADMIN_TOKEN ?? process.env.NEW_ADMIN_TOKEN) || '').trim()
    if (!/^[a-f0-9]{32}$/.test(token)) throw new GuardError('SSO_NEW_ADMIN_TOKEN must be set to 32 hex characters', 2, 'usage')

    await ensureIndex(guard, 'users', { email: 1 }, { unique: true })
    const now = new Date().toISOString()
    const action = await planUpsert(guard, {
      collection: 'users',
      filter: { email },
      set: { password: await hashAdminPassword(token), updatedAt: now },
      insert: { email, name: 'Owner', role: 'admin', createdAt: now },
    })
    const report = await guard.apply()
    if (report.mode === 'apply') console.log(`BOOTSTRAP_OK (${action === 'insert' ? 'created' : 'updated'})`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => bootstrapAdmin())
}
