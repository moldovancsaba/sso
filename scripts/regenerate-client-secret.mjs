#!/usr/bin/env node
/**
 * Regenerate OAuth client secret
 *
 * WHAT: Generates a new client secret, stores its bcrypt hash on the client, and writes the
 *       plaintext to an owner-only file. The old secret stops working at once.
 * WHY: Client secrets are hashed, so a lost one cannot be retrieved; it must be rotated.
 * HOW: Through the write guard: dry run by default; --apply asks for the database name, backs up
 *      the old hash, writes, and verifies (restore-write-backup.mjs can put the old hash back).
 *      The client is found by client_id (or the legacy id field). The plaintext goes to
 *      .<client name>-client-secret.local (or SSO_SECRET_OUT), mode 600, never to stdout.
 *
 *   node scripts/regenerate-client-secret.mjs <client_id>            # dry run
 *   node scripts/regenerate-client-secret.mjs <client_id> --apply    # write
 */

import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, positionals, requireArg, secretFileFor, writeSecretFile } from './lib/scriptCli.mjs'

export async function regenerateClientSecret({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const clientId = requireArg(positionals(argv)[0], 'usage: node scripts/regenerate-client-secret.mjs <client_id> [--apply]')
  const guard = await openWriteGuard({ script: 'regenerate-client-secret', argv, ...guardOptions })
  try {
    const matches = await guard.db.collection('oauthClients').find({ $or: [{ client_id: clientId }, { id: clientId }] }).toArray()
    if (matches.length === 0) throw new GuardError(`client not found: ${clientId}`, 1, 'not_found')
    if (matches.length > 1) throw new GuardError(`${matches.length} clients match ${clientId}; refusing`, 1, 'ambiguous')
    const client = matches[0]
    console.log(`client ${client.name} (${client.client_id || client.id})`)

    const newSecret = randomUUID()
    await guard.plan({
      collection: 'oauthClients',
      filter: { _id: client._id },
      update: { $set: { client_secret: await bcrypt.hash(newSecret, 12), updated_at: new Date().toISOString() } },
    })
    // Written before the database update, so a failed file write changes nothing.
    const secretOut = (process.env.SSO_SECRET_OUT ?? process.env.SECRET_OUT) || secretFileFor(client.name)
    if (!guard.dryRun) writeSecretFile(secretOut, `SSO_CLIENT_ID=${client.client_id || client.id}\nSSO_CLIENT_SECRET=${newSecret}\n`)
    const report = await guard.apply()
    if (report.mode === 'apply') {
      console.log(`New secret written to ${secretOut} (mode 600). Move it into the app's environment, then delete the file.`)
    }
    return report
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => regenerateClientSecret())
}
