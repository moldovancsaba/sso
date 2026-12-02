#!/usr/bin/env node
/**
 * Migration: Add require_pkce field to OAuth clients
 *
 * Date: 2025-10-06
 *
 * WHAT: Sets require_pkce: false on every OAuth client that has no require_pkce field.
 * WHY: PKCE should be optional for confidential clients (server-side with client_secret); this
 *      keeps existing clients working. Public clients (mobile/SPA) should set require_pkce: true.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the touched fields, writes, and verifies.
 *
 *   node scripts/migrations/2025-10-06-add-require-pkce-field.mjs            # dry run
 *   node scripts/migrations/2025-10-06-add-require-pkce-field.mjs --apply    # write
 */

import { openWriteGuard, runGuarded } from '../lib/writeGuard.mjs'
import { isMain } from '../lib/scriptCli.mjs'

export async function migrate({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'migration-2025-10-06-require-pkce', argv, ...guardOptions })
  try {
    await guard.plan({
      collection: 'oauthClients',
      filter: { require_pkce: { $exists: false } },
      update: { $set: { require_pkce: false, updated_at: new Date().toISOString() } },
    })
    return await guard.apply()
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => migrate())
}
