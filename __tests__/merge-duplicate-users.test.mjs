import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FakeDb } from './helpers/fakeDb.mjs'
import { mergeDuplicateUsers } from '../scripts/merge-duplicate-users.mjs'

const NOW = new Date('2026-12-02T15:00:00.000Z')
let db
let dir
let lines

function run(argv) {
  const io = { print: (l) => lines.push(l), isTTY: false, ask: async () => '' }
  return mergeDuplicateUsers({ argv, now: () => NOW, guardOptions: { db, dbName: 'sso_test', host: 'local', io, backupDir: dir } })
}

beforeEach(async () => {
  db = new FakeDb()
  lines = []
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-users-'))
  const users = db.collection('publicUsers')
  await users.insertOne({ _id: 'a', id: 'u-old', email: 'dup@example.com', createdAt: '2025-01-01T00:00:00.000Z', status: 'active', name: 'Old' })
  await users.insertOne({ _id: 'b', id: 'u-mid', email: 'dup@example.com', createdAt: '2025-06-01T00:00:00.000Z', status: 'active', name: 'Mid' })
  await users.insertOne({ _id: 'c', id: 'u-new', email: 'dup@example.com', createdAt: '2026-01-01T00:00:00.000Z', status: 'active', name: 'New' })
  await users.insertOne({ _id: 'd', id: 'u-solo', email: 'solo@example.com', createdAt: '2025-01-01T00:00:00.000Z', status: 'active', name: 'Solo' })
  const perms = db.collection('appPermissions')
  await perms.insertOne({ _id: 'p1', userId: 'u-old', clientId: 'app-a', role: 'user' })
  await perms.insertOne({ _id: 'p2', userId: 'u-mid', clientId: 'app-a', role: 'admin' }) // collides: kept account has app-a
  await perms.insertOne({ _id: 'p3', userId: 'u-mid', clientId: 'app-b', role: 'user' })
  await perms.insertOne({ _id: 'p4', userId: 'u-new', clientId: 'app-c', role: 'user' })
  await perms.insertOne({ _id: 'p5', userId: 'u-solo', clientId: 'app-a', role: 'user' })
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('merge-duplicate-users', () => {
  test('dry run writes nothing', async () => {
    const before = JSON.stringify([db.collection('publicUsers').docs, db.collection('appPermissions').docs])
    const r = await run([])
    expect(r).toMatchObject({ groups: 1, duplicates: 2, repointed: 2, skippedPermissions: 1 })
    expect(r.report.mode).toBe('dry-run')
    expect(JSON.stringify([db.collection('publicUsers').docs, db.collection('appPermissions').docs])).toBe(before)
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.ejson'))).toHaveLength(0)
    expect(lines.join('\n')).toContain('DRY RUN: nothing written')
  })

  test('apply needs the typed database name', async () => {
    await expect(run(['--apply'])).rejects.toMatchObject({ reason: 'no_confirmation' })
    await expect(run(['--apply', '--confirm-db=sso'])).rejects.toMatchObject({ reason: 'no_confirmation' })
    expect(db.collection('publicUsers').docs.every((d) => d.status === 'active')).toBe(true)
  })

  test('apply disables and marks duplicates, re-points permissions, deletes nothing', async () => {
    const r = await run(['--apply', '--confirm-db=sso_test'])
    expect(r.report.mode).toBe('apply')
    expect(fs.existsSync(r.report.backupFile)).toBe(true)

    const users = db.collection('publicUsers').docs
    expect(users).toHaveLength(4)
    const byId = Object.fromEntries(users.map((u) => [u.id, u]))
    expect(byId['u-old']).toMatchObject({ status: 'active' })
    expect(byId['u-old'].mergedInto).toBeUndefined()
    for (const id of ['u-mid', 'u-new']) {
      expect(byId[id]).toMatchObject({ status: 'disabled', mergedInto: 'u-old', mergedAt: NOW.toISOString(), name: expect.any(String) })
    }
    expect(byId['u-solo']).toMatchObject({ status: 'active' })

    const perms = Object.fromEntries(db.collection('appPermissions').docs.map((p) => [p._id, p]))
    expect(Object.keys(perms)).toHaveLength(5)
    expect(perms.p1.userId).toBe('u-old')
    expect(perms.p2.userId).toBe('u-mid') // left in place: would duplicate (u-old, app-a)
    expect(perms.p3.userId).toBe('u-old')
    expect(perms.p4.userId).toBe('u-old')
    expect(perms.p5.userId).toBe('u-solo')

    for (const name of ['publicUsers', 'appPermissions']) {
      expect(db.collection(name).calls.some((c) => /^delete/.test(c.op))).toBe(false)
    }

    // A second run finds nothing left to merge.
    lines = []
    const again = await run(['--apply', '--confirm-db=sso_test'])
    expect(again.groups).toBe(0)
  })
})
