#!/usr/bin/env node
/**
 * scripts/create-google-admin.mjs
 * WHAT: Creates a legacy admin user (users collection) that signs in to /admin with Google.
 * WHY: Replaces create-google-admin.mjs and create-prod-google-admin.mjs, which hardcoded the
 *      owner's e-mail address and the database name. The identity is now an argument and the
 *      target is whatever the write guard shows and the operator confirms.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name and
 *      inserts the user. Does nothing when a user with that e-mail already exists.
 *      The random 32-hex password is never used for Google sign-in; it is stored bcrypt-hashed.
 *
 *   node scripts/create-google-admin.mjs --email=<e-mail> --name="<Full Name>"            # dry run
 *   node scripts/create-google-admin.mjs --email=<e-mail> --name="<Full Name>" --apply    # write
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { argValue, isMain, requireArg, requireEmail } from './lib/scriptCli.mjs'
import { hashAdminPassword } from '../lib/users.mjs'

const USAGE = 'usage: node scripts/create-google-admin.mjs --email=<e-mail> --name="<Full Name>" [--apply]'

export async function createGoogleAdmin({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const email = requireEmail(argValue(argv, 'email'), USAGE)
  const name = requireArg(argValue(argv, 'name'), USAGE)
  const guard = await openWriteGuard({ script: 'create-google-admin', argv, ...guardOptions })
  try {
    const existing = await guard.db.collection('users').findOne({ email })
    if (existing) {
      console.log('Admin user already exists; nothing to do')
      console.log({ id: existing.id, email: existing.email, name: existing.name, role: existing.role })
      return null
    }
    const now = new Date().toISOString()
    await guard.insertOne('users', {
      id: randomUUID(),
      email,
      name,
      role: 'admin',
      password: await hashAdminPassword(randomBytes(16).toString('hex')),
      createdAt: now,
      updatedAt: now,
    })
    const report = await guard.apply()
    if (report.mode === 'apply') console.log(`Admin user ${email} created; sign in to /admin with that Google account`)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => createGoogleAdmin())
}
