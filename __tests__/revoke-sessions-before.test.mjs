import { jest } from '@jest/globals'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FakeDb } from './helpers/fakeDb.mjs'
import { revokeSessionsBefore, REVOKE_REASON } from '../scripts/revoke-sessions-before.mjs'

const T = '2026-12-02T12:00:00.000Z'
const NOW = new Date('2026-12-02T15:00:00.000Z')
let db
let dir
let lines

function io() { return { print: (l) => lines.push(l), isTTY: false, ask: async () => '' } }
function run(argv) {
  return revokeSessionsBefore({ argv, now: () => NOW, guardOptions: { db, dbName: 'sso_test', host: 'local', io: io(), backupDir: dir } })
}

beforeEach(async () => {
  db = new FakeDb()
  lines = []
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revoke-'))
  const s = db.collection('publicSessions')
  const future = '2026-12-20T00:00:00.000Z'
  for (const [i, createdAt] of ['2026-11-01T00:00:00.000Z', '2026-11-20T00:00:00.000Z', '2026-12-02T11:59:59.000Z', '2026-12-02T12:00:01.000Z', '2026-12-02T13:00:00.000Z', '2026-12-02T14:00:00.000Z'].entries()) {
    await s.insertOne({ _id: `s${i}`, tokenHash: `h${i}`, userId: `u${i}`, createdAt, expiresAt: future })
  }
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('revoke-sessions-before', () => {
  test('dry run writes nothing', async () => {
    const before = JSON.stringify(db.collection('publicSessions').docs)
    const r = await run([`--before=${T}`])
    expect(r).toMatchObject({ matched: 3, modified: 0, mode: 'dry-run' })
    expect(JSON.stringify(db.collection('publicSessions').docs)).toBe(before)
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.ejson'))).toHaveLength(0)
  })

  test('apply sets only the three fields, after a backup without tokenHash or userId', async () => {
    const r = await run([`--before=${T}`, '--apply', '--confirm-db=sso_test'])
    expect(r).toMatchObject({ matched: 3, modified: 3, mode: 'apply' })
    const docs = db.collection('publicSessions').docs
    const revoked = docs.filter((d) => d.revokeReason === REVOKE_REASON)
    expect(revoked.map((d) => d._id).sort()).toEqual(['s0', 's1', 's2'])
    for (const d of revoked) {
      expect(d.expiresAt).toBe(NOW.toISOString())
      expect(d.revokedAt).toBe(NOW.toISOString())
      expect(d.tokenHash).toBeDefined()
    }
    expect(docs.filter((d) => !d.revokeReason)).toHaveLength(3)
    const backup = fs.readFileSync(r.backupFile, 'utf8')
    expect(backup).not.toMatch(/tokenHash|userId|"h0"|"u0"/)
    expect((fs.statSync(r.backupFile).mode & 0o777).toString(8)).toBe('600')
    // a second run matches nothing
    const again = await run([`--before=${T}`, '--apply', '--confirm-db=sso_test'])
    expect(again.matched).toBe(0)
  })

  test('restore puts back expiresAt', async () => {
    const r = await run([`--before=${T}`, '--apply', '--confirm-db=sso_test'])
    await run([`--restore=${r.backupFile}`, '--apply', '--confirm-db=sso_test'])
    const docs = db.collection('publicSessions').docs
    expect(docs.every((d) => d.expiresAt === '2026-12-20T00:00:00.000Z')).toBe(true)
    expect(docs.some((d) => d.revokeReason)).toBe(false)
  })

  test('refuses non-string createdAt', async () => {
    await db.collection('publicSessions').insertOne({ _id: 'bad', createdAt: new Date(), expiresAt: '2026-12-20T00:00:00.000Z' })
    await expect(run([`--before=${T}`])).rejects.toMatchObject({ exitCode: 1, reason: 'non_string_created_at' })
  })

  test('apply without the typed database name is refused', async () => {
    await expect(run([`--before=${T}`, '--apply'])).rejects.toMatchObject({ exitCode: 1, reason: 'no_confirmation' })
    expect(db.collection('publicSessions').docs.some((d) => d.revokeReason)).toBe(false)
  })

  test('missing --before is a usage error', async () => {
    await expect(run([])).rejects.toMatchObject({ exitCode: 2 })
  })
})
