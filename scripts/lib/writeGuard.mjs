/**
 * scripts/lib/writeGuard.mjs — the one way an sso maintenance script writes to MongoDB
 *
 * WHAT: Dry run by default. With --apply: the target host and database are printed and the
 *       operator types the database name (or passes --confirm-db=<name> when stdin is not a
 *       terminal); every document that will change is backed up to an EJSON file (mode 600)
 *       BEFORE the first write; only field-scoped $set / $unset (and insertOne) are possible;
 *       after the write every touched document is re-read and verified.
 * WHY: Scripts in this folder used to write to whatever database .env pointed at, with no
 *      preview, no backup and no undo, including deleteMany on accounts and admin grants
 *      (security-embargo issue 36). The workspace preflight tooling only covers messmass, so
 *      sso needs its own equivalent.
 *
 * Exit codes (GuardError.exitCode): 0 ok | 1 refused or verify mismatch | 2 usage | 3 unreachable.
 */
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { MongoClient, BSON } from 'mongodb'
import dotenv from 'dotenv'

const { EJSON } = BSON

export const DEFAULT_BACKUP_DIR = '/Users/Shared/Projects/_backups'
export const MAX_DEFAULT = 10_000
const ALLOWED_OPS = new Set(['$set', '$unset'])
const SECRET_FIELD = /password|secret|token/i

export class GuardError extends Error {
  constructor(message, exitCode = 1, reason = 'refused') {
    super(message)
    this.name = 'GuardError'
    this.exitCode = exitCode
    this.reason = reason
  }
}

export function hostOf(uri) {
  try {
    return new URL(String(uri).replace(/^mongodb(\+srv)?:/i, 'http:')).hostname || 'unknown'
  } catch {
    return 'unknown'
  }
}

function argValue(argv, name) {
  const hit = argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : null
}

function getPath(doc, key) {
  return key.split('.').reduce((v, k) => (v == null ? undefined : v[k]), doc)
}

// WHAT: Absent fields stay absent (no key), so a restore can $unset them exactly.
function pick(doc, fields) {
  const out = {}
  for (const f of fields) {
    const v = getPath(doc, f)
    if (v !== undefined) out[f] = v
  }
  return out
}

// WHAT: Compare by value with object keys sorted at every level.
// WHY: EJSON.stringify keeps insertion order, so a $set that adds a new field next to an
//      existing one produced the same values in a different key order and failed verify
//      (observed on a production run, 2026-12-02: the write was correct, verify refused).
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]))
  }
  return value
}

function same(a, b) {
  const ser = (v) => EJSON.stringify(EJSON.serialize(v ?? null, { relaxed: false }), { relaxed: false })
  return JSON.stringify(canonical(JSON.parse(ser(a)))) === JSON.stringify(canonical(JSON.parse(ser(b))))
}

function maskFields(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) out[k] = SECRET_FIELD.test(k) ? '[masked]' : v
  return out
}

export function assertOnlyOps(update) {
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    throw new GuardError('update must be an object with $set and/or $unset', 1, 'forbidden_operator')
  }
  const keys = Object.keys(update)
  if (keys.length === 0) throw new GuardError('empty update', 1, 'forbidden_operator')
  for (const k of keys) {
    if (!ALLOWED_OPS.has(k)) {
      throw new GuardError(`operator ${k} is not allowed; only $set and $unset`, 1, 'forbidden_operator')
    }
    const fields = update[k]
    if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) {
      throw new GuardError(`${k} needs at least one field`, 1, 'forbidden_operator')
    }
    if (Object.keys(fields).some((f) => f.startsWith('$') || f === '_id')) {
      throw new GuardError(`${k} may not touch operators or _id`, 1, 'forbidden_operator')
    }
  }
}

function applyOps(before, update) {
  const after = { ...before }
  for (const [k, v] of Object.entries(update.$set || {})) after[k] = v
  for (const k of Object.keys(update.$unset || {})) delete after[k]
  return after
}

/** Resolve the target: SSO_ name first, then the legacy name; .env.local before .env. */
export function resolveTarget(env = process.env, cwd = process.cwd()) {
  let source = 'environment'
  if (!(env.SSO_MONGODB_URI ?? env.MONGODB_URI)) {
    for (const file of ['.env.local', '.env']) {
      const full = path.join(cwd, file)
      if (!fs.existsSync(full)) continue
      const parsed = dotenv.parse(fs.readFileSync(full))
      if (parsed.SSO_MONGODB_URI ?? parsed.MONGODB_URI) {
        for (const k of ['SSO_MONGODB_URI', 'MONGODB_URI', 'SSO_MONGODB_DB', 'MONGODB_DB']) {
          if (parsed[k] !== undefined && env[k] === undefined) env[k] = parsed[k]
        }
        source = file
        break
      }
    }
  }
  const uri = env.SSO_MONGODB_URI ?? env.MONGODB_URI
  const dbName = (env.SSO_MONGODB_DB ?? env.MONGODB_DB) || 'sso'
  return { uri, dbName, source }
}

async function promptLine(question, input, output) {
  const rl = readline.createInterface({ input, output })
  try {
    return await new Promise((resolve) => rl.question(question, (answer) => resolve(answer)))
  } finally {
    rl.close()
  }
}

export async function requireTypedConfirmation(dbName, argv, io) {
  const flag = argValue(argv, 'confirm-db')
  if (flag !== null) {
    if (flag !== dbName) throw new GuardError(`--confirm-db=${flag} does not match the target database ${dbName}`, 1, 'no_confirmation')
    return
  }
  if (!io.isTTY) throw new GuardError('APPLY needs --confirm-db=<database name> when stdin is not a terminal', 1, 'no_confirmation')
  const answer = (await io.ask(`Type the database name (${dbName}) to write to it: `)).trim()
  if (answer !== dbName) throw new GuardError('confirmation did not match; nothing written', 1, 'no_confirmation')
}

function utcStamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function appendGuardLog(backupDir, entry) {
  try {
    fs.appendFileSync(path.join(backupDir, 'sso-write-guard.log'), JSON.stringify(entry) + '\n', { mode: 0o600 })
  } catch {
    // The console line is the record when the log file is not writable.
  }
}

/**
 * openWriteGuard
 * @param {object} opts
 * @param {string} opts.script  script name, used in backup file names and logs
 * @param {string[]} [opts.argv]
 * @param {import('mongodb').Db} [opts.db]  injected database (tests); skips connecting
 * @param {string} [opts.dbName] name of the injected database
 * @param {string} [opts.host]   host label of the injected database
 * @param {object} [opts.io]     { print, isTTY, ask } (tests)
 * @param {string} [opts.backupDir]
 */
export async function openWriteGuard({ script, argv = process.argv.slice(2), db: injectedDb, dbName: injectedName, host: injectedHost, io: ioOverride, backupDir } = {}) {
  if (!script) throw new GuardError('openWriteGuard needs a script name', 2, 'usage')
  const io = {
    print: (line) => console.log(line),
    isTTY: Boolean(process.stdin.isTTY),
    ask: (q) => promptLine(q, process.stdin, process.stdout),
    ...ioOverride,
  }
  const apply = argv.includes('--apply')
  const maxArg = argValue(argv, 'max')
  const max = maxArg === null ? MAX_DEFAULT : Number(maxArg)
  if (!Number.isFinite(max) || max < 0) throw new GuardError('--max must be a number', 2, 'usage')
  const dir = backupDir || process.env.SSO_BACKUP_DIR || DEFAULT_BACKUP_DIR

  let client = null
  let db = injectedDb
  let dbName = injectedName
  let host = injectedHost || 'injected'
  let source = 'injected'
  if (!db) {
    const target = resolveTarget()
    if (!target.uri) throw new GuardError('SSO_MONGODB_URI is not set', 2, 'usage')
    dbName = target.dbName
    host = hostOf(target.uri)
    source = target.source
    try {
      client = await new MongoClient(target.uri, { serverSelectionTimeoutMS: 5000 }).connect()
    } catch {
      throw new GuardError(`target ${host} is unreachable`, 3, 'unreachable')
    }
    db = client.db(dbName)
  }

  io.print(`target ${host} / ${dbName} / ${apply ? 'APPLY' : 'DRY RUN'} (URI from ${source})`)
  if (apply) {
    try {
      await requireTypedConfirmation(dbName, argv, io)
    } catch (err) {
      appendGuardLog(dir, { event: 'sso_write_guard_refused', script, reason: err.reason || 'no_confirmation', at: new Date().toISOString() })
      if (client) await client.close().catch(() => {})
      throw err
    }
  }

  const plans = []
  const inserts = []

  const guard = {
    db,
    dbName,
    host,
    dryRun: !apply,

    async plan({ collection, filter, update }) {
      if (!collection || typeof collection !== 'string') throw new GuardError('plan needs a collection', 2, 'usage')
      if (!filter || typeof filter !== 'object') throw new GuardError('plan needs a filter object', 2, 'usage')
      assertOnlyOps(update)
      const fields = [...Object.keys(update.$set || {}), ...Object.keys(update.$unset || {})]
      const docs = await db.collection(collection).find(filter).toArray()
      if (docs.length > max) {
        throw new GuardError(`${docs.length} documents match in ${collection}; pass --max=${docs.length} if that is intended`, 1, 'too_many')
      }
      const planned = docs.map((d) => ({ _id: d._id, before: pick(d, fields), after: applyOps(pick(d, fields), update), full: d }))
      const changing = planned.filter((p) => !same(p.before, p.after))
      plans.push({ collection, filter, update, fields, planned: changing, matched: docs.length, modified: 0 })
      if (docs.length === 0) {
        io.print(`${collection}: 0 documents match; nothing to do`)
      } else {
        io.print(`${collection}: ${docs.length} match, ${changing.length} would change`)
        for (const p of changing.slice(0, 5)) {
          io.print(`  ${EJSON.stringify(p._id)}  ${JSON.stringify(maskFields(p.before))} -> ${JSON.stringify(maskFields(p.after))}`)
        }
      }
      return changing.map(({ _id, before, after }) => ({ _id, before, after }))
    },

    async insertOne(collection, doc) {
      if (!doc || typeof doc !== 'object') throw new GuardError('insertOne needs a document', 2, 'usage')
      inserts.push({ collection, doc })
      io.print(`${collection}: 1 insert planned ${JSON.stringify(maskFields(Object.fromEntries(Object.keys(doc).slice(0, 6).map((k) => [k, typeof doc[k] === 'object' ? '[object]' : doc[k]]))))}`)
    },

    async apply() {
      const report = {
        script,
        host,
        db: dbName,
        mode: apply ? 'apply' : 'dry-run',
        plans: plans.map((p) => ({ collection: p.collection, matched: p.matched, modified: 0, planned: p.planned.length })),
        inserts: inserts.length,
        backupFile: null,
      }
      if (!apply) {
        io.print('DRY RUN: nothing written. Re-run with --apply.')
        return report
      }
      if (plans.every((p) => p.planned.length === 0) && inserts.length === 0) {
        io.print('nothing to write')
        return report
      }

      // 1. Backup before any write. A failure here means nothing is written.
      let file
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
        file = path.join(dir, `sso-${script}-${utcStamp()}.ejson`)
        const body = {
          script,
          host,
          db: dbName,
          createdAt: new Date().toISOString(),
          plans: plans.map((p) => ({ collection: p.collection, fields: p.fields, docs: p.planned.map(({ _id, before, after }) => ({ _id, before, after })) })),
          inserts: inserts.map((i) => ({ collection: i.collection, _id: i.doc._id ?? null })),
        }
        fs.writeFileSync(file, EJSON.stringify(body, { relaxed: false }, 1), { mode: 0o600, flag: 'wx' })
      } catch (err) {
        appendGuardLog(dir, { event: 'sso_write_guard_refused', script, reason: 'backup_failed', at: new Date().toISOString() })
        throw new GuardError(`backup failed (${err.code || err.message}); nothing written`, 1, 'backup_failed')
      }
      io.print(`backup written: ${file}`)
      report.backupFile = file

      // 2. Write, field-scoped, only on planned ids that still match the filter.
      for (const [i, p] of plans.entries()) {
        if (p.planned.length === 0) continue
        let modified = 0
        for (let start = 0; start < p.planned.length; start += 1000) {
          const ids = p.planned.slice(start, start + 1000).map((x) => x._id)
          const r = await db.collection(p.collection).updateMany({ $and: [{ _id: { $in: ids } }, p.filter] }, p.update)
          modified += r.modifiedCount
        }
        p.modified = modified
        report.plans[i].modified = modified
        io.print(`${p.collection}: modified ${modified}`)

        // 3. Verify: planned fields equal `after`, every other field unchanged.
        const byId = new Map(p.planned.map((x) => [EJSON.stringify(x._id), x]))
        const now = await db.collection(p.collection).find({ _id: { $in: p.planned.map((x) => x._id) } }).toArray()
        for (const d of now) {
          const plan = byId.get(EJSON.stringify(d._id))
          const fieldsOk = same(pick(d, p.fields), plan.after)
          const restBefore = { ...plan.full }
          const restNow = { ...d }
          for (const f of p.fields) { delete restBefore[f]; delete restNow[f] }
          if (!fieldsOk || !same(restBefore, restNow)) {
            appendGuardLog(dir, { event: 'sso_write_guard_refused', script, reason: 'verify_mismatch', collection: p.collection, at: new Date().toISOString() })
            io.print(`verify [FAIL] ${p.collection} ${EJSON.stringify(d._id)}`)
            io.print(`restore with: node scripts/restore-write-backup.mjs --restore=${file} --apply`)
            throw new GuardError(`verify mismatch in ${p.collection} at ${EJSON.stringify(d._id)}`, 1, 'verify_mismatch')
          }
        }
        io.print(`verify [PASS] ${p.collection}`)
      }

      for (const ins of inserts) {
        await db.collection(ins.collection).insertOne(ins.doc)
        io.print(`${ins.collection}: inserted 1`)
      }

      for (const p of report.plans) {
        const entry = { event: 'sso_write_guard_applied', script, collection: p.collection, matched: p.matched, modified: p.modified, backup_file: file, at: new Date().toISOString() }
        io.print(JSON.stringify(entry))
        appendGuardLog(dir, entry)
      }
      return report
    },

    async close() {
      if (client) await client.close().catch(() => {})
    },
  }
  return guard
}

/**
 * restoreFromBackup
 * WHAT: Puts the planned fields of a backup back, one document at a time, and only where the
 *       current value still equals the value the guarded run wrote. Anything changed since is
 *       skipped and reported, never overwritten.
 */
export async function restoreFromBackup(file, { db, apply = false, io = { print: (l) => console.log(l) } } = {}) {
  let body
  try {
    body = EJSON.parse(fs.readFileSync(file, 'utf8'), { relaxed: false })
  } catch (err) {
    throw new GuardError(`cannot read backup ${file}: ${err.message}`, 2, 'usage')
  }
  const report = { file, mode: apply ? 'apply' : 'dry-run', restored: 0, skipped: [] }
  for (const p of body.plans || []) {
    for (const d of p.docs) {
      const current = await db.collection(p.collection).findOne({ _id: d._id })
      if (!current || !same(pick(current, p.fields), d.after)) {
        report.skipped.push({ collection: p.collection, _id: EJSON.stringify(d._id) })
        continue
      }
      const $set = {}
      const $unset = {}
      for (const f of p.fields) {
        if (d.before[f] === undefined) $unset[f] = ''
        else $set[f] = d.before[f]
      }
      const update = {}
      if (Object.keys($set).length) update.$set = $set
      if (Object.keys($unset).length) update.$unset = $unset
      if (apply) await db.collection(p.collection).updateOne({ _id: d._id }, update)
      report.restored += 1
    }
  }
  io.print(`${apply ? 'restored' : 'would restore'} ${report.restored}; skipped ${report.skipped.length} (changed since the run)`)
  for (const s of report.skipped.slice(0, 5)) io.print(`  skipped ${s.collection} ${s._id}`)
  if (!apply) io.print('DRY RUN: nothing written. Re-run with --apply.')
  return report
}

/** runGuarded: maps GuardError exit codes for the script entry point. */
export function runGuarded(main) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err instanceof GuardError ? `${err.reason}: ${err.message}` : `error: ${err?.message || err}`)
      process.exit(err instanceof GuardError ? err.exitCode : 1)
    })
}
