#!/usr/bin/env node
/**
 * scripts/disable-pin.mjs
 * WHAT: Disables PIN verification in the database settings (systemSettings, _id 'system').
 * WHY: Allow disabling PIN without redeploying or changing environment variables.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs
 *      up the two touched fields, sets them, and verifies. Creates the settings document when
 *      it does not exist yet.
 *
 *   node scripts/disable-pin.mjs                              # dry run
 *   node scripts/disable-pin.mjs --apply [--confirm-db=sso]   # write
 */
import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { isMain, planUpsert } from './lib/scriptCli.mjs'

export async function disablePin({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'disable-pin', argv, ...guardOptions })
  try {
    await planUpsert(guard, {
      collection: 'systemSettings',
      filter: { _id: 'system' },
      set: { pin_verification_enabled: false, updatedAt: new Date().toISOString() },
      insert: { _id: 'system' },
    })
    const report = await guard.apply()
    if (report.mode === 'apply') console.log('PIN verification disabled in the database')
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => disablePin())
}
