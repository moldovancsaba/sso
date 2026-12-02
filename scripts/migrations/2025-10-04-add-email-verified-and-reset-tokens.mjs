#!/usr/bin/env node
/**
 * scripts/migrations/2025-10-04-add-email-verified-and-reset-tokens.mjs
 * WHAT: Adds emailVerified=false / emailVerifiedAt=null to users, publicUsers and orgUsers that
 *       lack the field, and creates the indexes of orgEmailConfigs and passwordResetTokens.
 * WHY: Database schema update required for SSO v5.1.0 email and password reset features.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, verifies, then creates the (additive, idempotent) indexes.
 *
 *   node scripts/migrations/2025-10-04-add-email-verified-and-reset-tokens.mjs            # dry run
 *   node scripts/migrations/2025-10-04-add-email-verified-and-reset-tokens.mjs --apply    # write
 */
import { openWriteGuard, runGuarded } from '../lib/writeGuard.mjs'
import { ensureIndex, isMain } from '../lib/scriptCli.mjs'

const USER_COLLECTIONS = ['users', 'publicUsers', 'orgUsers']

const INDEXES = [
  ['orgEmailConfigs', { orgId: 1 }, { unique: true, name: 'orgId_unique' }],
  ['orgEmailConfigs', { createdAt: -1 }, { name: 'createdAt_desc' }],
  ['passwordResetTokens', { tokenHash: 1 }, { unique: true, name: 'tokenHash_unique' }],
  ['passwordResetTokens', { jti: 1 }, { unique: true, name: 'jti_unique' }],
  ['passwordResetTokens', { email: 1, userType: 1 }, { name: 'email_userType' }],
  ['passwordResetTokens', { orgId: 1 }, { name: 'orgId', sparse: true }],
  ['passwordResetTokens', { usedAt: 1 }, { name: 'usedAt', sparse: true }],
  // TTL: a token document is removed by MongoDB once its expTs date has passed.
  ['passwordResetTokens', { expTs: 1 }, { expireAfterSeconds: 0, name: 'expTs_ttl' }],
]

export async function runMigration({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'migration-2025-10-04-email-verified', argv, ...guardOptions })
  try {
    const now = new Date().toISOString()
    for (const collection of USER_COLLECTIONS) {
      await guard.plan({
        collection,
        filter: { emailVerified: { $exists: false } },
        update: { $set: { emailVerified: false, emailVerifiedAt: null, updatedAt: now } },
      })
    }
    const report = await guard.apply()
    for (const [collection, spec, options] of INDEXES) await ensureIndex(guard, collection, spec, options)
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => runMigration())
}
