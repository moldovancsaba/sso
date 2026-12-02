import { jest } from '@jest/globals'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FakeDb } from './helpers/fakeDb.mjs'
import { openWriteGuard, restoreFromBackup, GuardError } from '../scripts/lib/writeGuard.mjs'

let db
let dir
let lines
const io = (over = {}) => ({ print: (l) => lines.push(l), isTTY: false, ask: async () => '', ...over })
const open = (argv, over = {}) => openWriteGuard({ script: 'unit', argv, db, dbName: 'sso_test', host: 'local', io: io(over.io), backupDir: over.backupDir || dir })

beforeEach(async () => {
  db = new FakeDb()
  lines = []
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'))
  const users = db.collection('publicUsers')
  await users.insertOne({ _id: 'a', id: 'u1', status: 'active', name: 'A', passwordHash: 'h1' })
  await users.insertOne({ _id: 'b', id: 'u2', status: 'active', name: 'B', passwordHash: 'h2' })
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const plan = (g) => g.plan({ collection: 'publicUsers', filter: { status: 'active' }, update: { $set: { status: 'disabled' } } })

describe('write guard', () => {
  test('dry run writes nothing', async () => {
    const g = await open([])
    expect(g.dryRun).toBe(true)
    const planned = await plan(g)
    expect(planned).toHaveLength(2)
    const report = await g.apply()
    expect(report.mode).toBe('dry-run')
    expect(db.collection('publicUsers').docs.every((d) => d.status === 'active')).toBe(true)
    expect(lines.join('\n')).toContain('target local / sso_test / DRY RUN')
    expect(lines.join('\n')).toContain('DRY RUN: nothing written')
  })

  test('apply needs typed db name', async () => {
    await expect(open(['--apply'])).rejects.toMatchObject({ reason: 'no_confirmation', exitCode: 1 })
    await expect(open(['--apply', '--confirm-db=other'])).rejects.toMatchObject({ reason: 'no_confirmation' })
    await expect(open(['--apply'], { io: { isTTY: true, ask: async () => 'wrong' } })).rejects.toMatchObject({ reason: 'no_confirmation' })
    const g = await open(['--apply'], { io: { isTTY: true, ask: async () => 'sso_test' } })
    expect(g.dryRun).toBe(false)
  })

  test('backup precedes write', async () => {
    const order = []
    const col = db.collection('publicUsers')
    const realUpdate = col.updateMany.bind(col)
    col.updateMany = async (...a) => { order.push(fs.readdirSync(dir).some((f) => f.endsWith('.ejson')) ? 'write-after-backup' : 'write-before-backup'); return realUpdate(...a) }
    const g = await open(['--apply', '--confirm-db=sso_test'])
    await plan(g)
    const report = await g.apply()
    expect(order).toEqual(['write-after-backup'])
    expect(fs.existsSync(report.backupFile)).toBe(true)
    expect(db.collection('publicUsers').docs.every((d) => d.status === 'disabled')).toBe(true)
  })

  test('backup failure aborts', async () => {
    const blocker = path.join(dir, 'not-a-dir')
    fs.writeFileSync(blocker, 'x')
    const g = await open(['--apply', '--confirm-db=sso_test'], { backupDir: path.join(blocker, 'sub') })
    await plan(g)
    await expect(g.apply()).rejects.toMatchObject({ reason: 'backup_failed' })
    expect(db.collection('publicUsers').docs.every((d) => d.status === 'active')).toBe(true)
  })

  test('verify detects foreign field change', async () => {
    const col = db.collection('publicUsers')
    const realUpdate = col.updateMany.bind(col)
    col.updateMany = async (filter, update) => realUpdate(filter, { $set: { ...update.$set, name: 'changed' } })
    const g = await open(['--apply', '--confirm-db=sso_test'])
    await plan(g)
    await expect(g.apply()).rejects.toMatchObject({ reason: 'verify_mismatch' })
    expect(lines.join('\n')).toContain('verify [FAIL]')
  })

  test('rejects forbidden operators', async () => {
    const g = await open([])
    for (const update of [{ $push: { a: 1 } }, { $inc: { n: 1 } }, { status: 'x' }, { $set: { _id: 'x' } }, {}]) {
      await expect(g.plan({ collection: 'publicUsers', filter: {}, update })).rejects.toBeInstanceOf(GuardError)
    }
    expect(g.replaceOne).toBeUndefined()
    expect(g.deleteMany).toBeUndefined()
    expect(g.drop).toBeUndefined()
  })

  test('masks secret-named fields', async () => {
    const g = await open([])
    await g.plan({ collection: 'publicUsers', filter: { id: 'u1' }, update: { $set: { passwordHash: 'new-hash-value' } } })
    const out = lines.join('\n')
    expect(out).toContain('[masked]')
    expect(out).not.toContain('h1')
    expect(out).not.toContain('new-hash-value')
  })

  test('restore is field-scoped', async () => {
    const g = await open(['--apply', '--confirm-db=sso_test'])
    await plan(g)
    const { backupFile } = await g.apply()
    // someone changes u2 after the run: restore must skip it
    await db.collection('publicUsers').updateOne({ id: 'u2' }, { $set: { status: 'active', name: 'B2' } })
    await db.collection('publicUsers').updateOne({ id: 'u1' }, { $set: { name: 'A2' } })
    const r = await restoreFromBackup(backupFile, { db, apply: true, io: io() })
    expect(r.restored).toBe(1)
    expect(r.skipped).toHaveLength(1)
    const u1 = await db.collection('publicUsers').findOne({ id: 'u1' })
    expect(u1).toMatchObject({ status: 'active', name: 'A2' })
  })

  test('verify passes when a $set adds a new field next to an existing one', async () => {
    const g = await open(['--apply', '--confirm-db=sso_test'])
    await g.plan({ collection: 'publicUsers', filter: { id: 'u1' }, update: { $set: { passwordHash: 'h9', invalidatedAt: 'now', name: 'A' } } })
    await expect(g.apply()).resolves.toMatchObject({ mode: 'apply' })
    expect(lines.join('\n')).toContain('verify [PASS]')
  })

  test('--max guard', async () => {
    const g = await open(['--max=1'])
    await expect(plan(g)).rejects.toMatchObject({ reason: 'too_many' })
    const g2 = await open(['--max=2'])
    await expect(plan(g2)).resolves.toHaveLength(2)
  })
})
