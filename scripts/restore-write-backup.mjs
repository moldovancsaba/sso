#!/usr/bin/env node
/**
 * scripts/restore-write-backup.mjs
 * WHAT: Undoes a guarded run from its backup file, field by field.
 * WHY: Every guarded write leaves an EJSON backup; this puts the planned fields back where
 *      they still hold the value the run wrote, and skips (and reports) anything changed since.
 *
 *   node scripts/restore-write-backup.mjs --restore=<backup.ejson>            # dry run
 *   node scripts/restore-write-backup.mjs --restore=<backup.ejson> --apply    # write
 */
import { openWriteGuard, restoreFromBackup, runGuarded, GuardError } from './lib/writeGuard.mjs'

runGuarded(async () => {
  const argv = process.argv.slice(2)
  const file = (argv.find((a) => a.startsWith('--restore=')) || '').slice('--restore='.length)
  if (!file) throw new GuardError('--restore=<backup file> is required', 2, 'usage')
  const guard = await openWriteGuard({ script: 'restore-write-backup', argv })
  try {
    await restoreFromBackup(file, { db: guard.db, apply: !guard.dryRun })
  } finally {
    await guard.close()
  }
})
