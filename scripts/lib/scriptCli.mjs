/**
 * scripts/lib/scriptCli.mjs — small helpers shared by the guarded maintenance scripts
 *
 * WHAT: Argument parsing, the "run only when executed directly" check, an upsert built on the
 *       write guard (a field-scoped $set on the existing document, or insertOne when missing),
 *       index creation that is skipped in a dry run, and an owner-only secret file writer.
 * WHY: Every write script used to hand-roll these, and the hand-rolled versions are where the
 *      unguarded upserts, hardcoded identities and secrets printed to stdout came from
 *      (security-embargo issue 36). Writes still go only through the guard.
 */
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import dotenv from 'dotenv'
import { GuardError } from './writeGuard.mjs'

/** --name=value or --name value; null when absent. */
export function argValue(argv, name) {
  const eq = argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null
}

/** Every --name=value occurrence, in order (for repeatable flags). */
export function argValues(argv, name) {
  return argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3))
}

/** Arguments that are not flags. A value following a bare `--flag` counts as that flag's value. */
export function positionals(argv, flagsWithValues = []) {
  const out = []
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a.startsWith('--')) {
      if (flagsWithValues.includes(a.slice(2))) i += 1
      continue
    }
    out.push(a)
  }
  return out
}

export function requireArg(value, usage) {
  if (value === null || value === undefined || String(value).trim() === '') throw new GuardError(usage, 2, 'usage')
  return String(value).trim()
}

export function requireEmail(value, usage) {
  const email = requireArg(value, usage).toLowerCase()
  if (!email.includes('@')) throw new GuardError(`not an e-mail address: ${email}`, 2, 'usage')
  return email
}

/** True when the module is the script node was started with (not when a test imports it). */
export function isMain(metaUrl) {
  return Boolean(process.argv[1]) && metaUrl === pathToFileURL(process.argv[1]).href
}

/**
 * Loads non-database settings (signing keys, magic-link secret, ...) from .env.local and .env.
 * Call it AFTER openWriteGuard: the guard decides and prints the database target first, and
 * dotenv never overrides a variable that is already set.
 */
export function loadLocalEnv() {
  dotenv.config({ path: '.env.local', quiet: true })
  dotenv.config({ quiet: true })
}

/**
 * planUpsert
 * WHAT: The guarded replacement for `updateOne(filter, update, { upsert: true })`.
 *       Existing document -> field-scoped $set planned on its _id. Missing -> insertOne of
 *       `insert` merged with `set`.
 * @returns {Promise<'update'|'insert'>}
 */
export async function planUpsert(guard, { collection, filter, set, insert = {} }) {
  const existing = await guard.db.collection(collection).findOne(filter)
  if (existing) {
    await guard.plan({ collection, filter: { _id: existing._id }, update: { $set: set } })
    return 'update'
  }
  await guard.insertOne(collection, { ...insert, ...set })
  return 'insert'
}

/** createIndex only with --apply; additive and idempotent, so it needs no backup. */
export async function ensureIndex(guard, collection, spec, options = {}, print = (l) => console.log(l)) {
  const label = `${collection} index ${JSON.stringify(spec)}${options.unique ? ' (unique)' : ''}`
  if (guard.dryRun) {
    print(`would ensure ${label}`)
    return
  }
  try {
    await guard.db.collection(collection).createIndex(spec, options)
    print(`ensured ${label}`)
  } catch (err) {
    // 85/86: an equivalent index already exists under another name or options.
    if (err?.code === 85 || err?.code === 86) print(`${label} already exists`)
    else throw err
  }
}

/** Writes a credential to an owner-only file instead of stdout. */
export function writeSecretFile(file, body) {
  fs.writeFileSync(file, body, { mode: 0o600 })
  fs.chmodSync(file, 0o600)
}

/** File name for a plaintext client secret; matches the `*-client-secret.local` .gitignore rule. */
export function secretFileFor(clientName) {
  const slug = String(clientName || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client'
  return `.${slug}-client-secret.local`
}
