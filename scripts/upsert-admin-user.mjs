#!/usr/bin/env node
// scripts/upsert-admin-user.mjs
// WHAT: Creates or updates a legacy admin user (users collection) with the given e-mail, name,
//       role and password, through lib/users.mjs (the password is stored bcrypt-hashed there).
// HOW: Opens the write guard first (target shown; a dry run unless --apply, and --apply asks for
//      the database name). The e-mail is required; it used to default to a fixed account.
// SECURITY: Never prints the password. Reads it from SSO_UPSERT_PASSWORD only.
//
//   SSO_UPSERT_EMAIL=<e-mail> SSO_UPSERT_PASSWORD=... node scripts/upsert-admin-user.mjs            # dry run
//   SSO_UPSERT_EMAIL=<e-mail> SSO_UPSERT_PASSWORD=... node scripts/upsert-admin-user.mjs --apply    # write
//   (optional: SSO_UPSERT_NAME, SSO_UPSERT_ROLE)

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, loadLocalEnv, requireEmail } from './lib/scriptCli.mjs'
import { getUsersCollection, findUserByEmail, createUser, ensureUserUuid, updateUserPassword, updateUser } from '../lib/users.mjs'

export async function upsertAdminUser({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'upsert-admin-user', argv, ...guardOptions })
  try {
    loadLocalEnv()
    const email = requireEmail((process.env.SSO_UPSERT_EMAIL ?? process.env.UPSERT_EMAIL), 'usage: SSO_UPSERT_EMAIL=<e-mail> SSO_UPSERT_PASSWORD=... node scripts/upsert-admin-user.mjs [--apply]')
    const name = ((process.env.SSO_UPSERT_NAME ?? process.env.UPSERT_NAME) || email.split('@')[0]).toString().trim()
    const requestedRole = ((process.env.SSO_UPSERT_ROLE ?? process.env.UPSERT_ROLE) || 'admin').toString().trim().toLowerCase()
    const role = requestedRole === 'super-admin' ? 'admin' : requestedRole
    const secret = ((process.env.SSO_UPSERT_PASSWORD ?? process.env.UPSERT_PASSWORD) || '').toString().trim()
    if (!secret) throw new GuardError('set SSO_UPSERT_PASSWORD (it is never printed)', 2, 'usage')

    if (guard.dryRun) {
      const existing = await guard.db.collection('users').findOne({ email })
      console.log(existing
        ? `users: would update ${email} (id ${existing.id || existing._id}): password, name, role=${role}`
        : `users: would create ${email} (name ${name}, role ${role})`)
      return await guard.apply()
    }

    await getUsersCollection() // ensures the collection's indexes
    let user = await findUserByEmail(email)
    if (!user) {
      user = await ensureUserUuid(await createUser({ email, name, role, password: secret }))
      console.log(JSON.stringify({ status: 'CREATED', email: user.email, id: user.id, role: user.role }, null, 2))
      return user
    }
    user = await ensureUserUuid(user)
    await updateUserPassword(user.id || user._id?.toString(), secret)
    const updated = await updateUser(user.id || user._id?.toString(), { name, role })
    console.log(JSON.stringify({ status: 'UPDATED', email: updated.email, id: updated.id || updated._id?.toString(), role: updated.role }, null, 2))
    return updated
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => upsertAdminUser())
}
