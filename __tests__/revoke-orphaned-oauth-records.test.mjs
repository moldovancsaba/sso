import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FakeDb } from './helpers/fakeDb.mjs'
import { revokeOrphanedOAuthRecords } from '../scripts/revoke-orphaned-oauth-records.mjs'

test('only live records without an account end, and a dry run writes nothing', async () => {
  const db = new FakeDb()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orphans-'))
  await db.collection('publicUsers').insertOne({ id: 'user' })
  await db.collection('users').insertOne({ id: 'admin' })
  for (const name of ['refreshTokens', 'userConsents']) {
    for (const user_id of ['user', 'admin', 'gone', null]) await db.collection(name).insertOne({ user_id, revoked_at: null })
  }
  const run = (argv) => revokeOrphanedOAuthRecords({
    argv, guardOptions: { db, dbName: 'sso_test', host: 'local', backupDir: dir, io: { print: () => {}, isTTY: false, ask: async () => '' } },
  })
  const ended = () => ['refreshTokens', 'userConsents'].map((name) => db.collection(name).docs.filter((doc) => doc.revoked_at).map((doc) => doc.user_id))

  expect(await run([])).toMatchObject({ mode: 'dry-run', users: 1, refreshTokens: 1, consents: 1 })
  expect(ended()).toEqual([[], []])
  await run(['--apply', '--confirm-db=sso_test'])
  expect(ended()).toEqual([['gone'], ['gone']])
  fs.rmSync(dir, { recursive: true, force: true })
})
