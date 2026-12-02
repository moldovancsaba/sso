import { checkScriptFile, findScriptSafetyViolations, importedLibWriters, guardSpecifierFor } from '../scripts/lib/scriptSafetyRules.mjs'

// Fixture texts are built from parts so this test file never contains the patterns it checks
// in a form another scanner could mistake for real code.
const DEL_MANY = ['delete', 'Many('].join('')
const LITERAL = ['Sec', 'ret', '123', '!'].join('')

const unguarded = `import { getDb } from '../lib/db.mjs'
const db = await getDb()
await db.collection('publicUsers').updateOne({ id: 'x' }, { $set: { status: 'disabled' } })
`

const guarded = `import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
const guard = await openWriteGuard({ script: 'x' })
await guard.plan({ collection: 'publicUsers', filter: { id: 'x' }, update: { $set: { status: 'disabled' } } })
await guard.insertOne('publicUsers', { id: 'y' })
await guard.apply()
`

describe('repo guardrails: scripts/', () => {
  test('an unguarded updateOne fails', () => {
    const out = checkScriptFile('scripts/fixture.mjs', unguarded)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/writes to MongoDB \(calls \.updateOne\(\)\) without importing \.\/lib\/writeGuard\.mjs/)
  })

  test('a guarded script passes', () => {
    expect(checkScriptFile('scripts/fixture.mjs', guarded)).toEqual([])
  })

  test('a migration must import the guard from ../lib/', () => {
    expect(guardSpecifierFor('scripts/migrations/m.mjs')).toBe('../lib/writeGuard.mjs')
    expect(checkScriptFile('scripts/migrations/m.mjs', guarded)).toHaveLength(1)
    expect(checkScriptFile('scripts/migrations/m.mjs', guarded.replace('./lib/writeGuard.mjs', '../lib/writeGuard.mjs'))).toEqual([])
  })

  test('deleteMany is banned even with the guard imported', () => {
    const text = `${guarded}await guard.db.collection('publicUsers').${DEL_MANY}{})\n`
    const out = checkScriptFile('scripts/fixture.mjs', text)
    expect(out.some((o) => o.includes('is banned in scripts/'))).toBe(true)
  })

  test('drop and replaceOne are banned', () => {
    expect(checkScriptFile('scripts/a.mjs', `${guarded}await c${['.dr', 'op('].join('')})\n`).join()).toMatch(/banned/)
    expect(checkScriptFile('scripts/b.mjs', `${guarded}await c.${['replace', 'One('].join('')}{}, {})\n`).join()).toMatch(/banned/)
  })

  test('bcrypt.hash with a literal first argument fails', () => {
    const text = `import bcrypt from 'bcryptjs'\nconst h = await bcrypt.hash('${LITERAL}', 12)\n`
    expect(checkScriptFile('scripts/fixture.mjs', text).join()).toMatch(/bcrypt called with a string literal/)
    expect(checkScriptFile('scripts/fixture.mjs', `const ok = await bcrypt.compare("${LITERAL}", hash)\n`).join()).toMatch(/bcrypt/)
    expect(checkScriptFile('scripts/fixture.mjs', 'const h = await bcrypt.hash(secret, 12)\n')).toEqual([])
  })

  test('a password literal fails', () => {
    for (const name of ['password', 'defaultPassword', 'TEST_PASSWORD', 'newPassword']) {
      const out = checkScriptFile('scripts/fixture.mjs', `const ${name} = '${LITERAL}'\n`)
      expect(out.join()).toMatch(/password-named variable assigned a string literal/)
    }
    expect(checkScriptFile('scripts/fixture.mjs', 'const password = process.env.SSO_UPSERT_PASSWORD\n')).toEqual([])
  })

  test('importing a known lib writer without the guard fails; comments do not count', () => {
    const viaLib = `import { registerClient } from '../lib/oauth/clients.mjs'\nawait registerClient({})\n`
    expect(importedLibWriters('scripts/r.mjs', viaLib)).toEqual(['registerClient (lib/oauth/clients.mjs)'])
    expect(checkScriptFile('scripts/r.mjs', viaLib).join()).toMatch(/imports registerClient/)
    const dynamic = `const { createMagicToken } = await import('../lib/magic.mjs')\n`
    expect(checkScriptFile('scripts/r.mjs', dynamic).join()).toMatch(/imports createMagicToken/)
    const readOnly = `import { getClient } from '../lib/oauth/clients.mjs'\n// see registerClient and .updateOne( in lib\n`
    expect(checkScriptFile('scripts/r.mjs', readOnly)).toEqual([])
  })

  test('only scripts/ is scanned and the guard itself is exempt', () => {
    const files = { 'lib/x.mjs': unguarded, 'scripts/lib/writeGuard.mjs': unguarded, 'scripts/ok.mjs': guarded, 'scripts/bad.mjs': unguarded }
    const out = findScriptSafetyViolations(Object.keys(files), (f) => files[f])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/^scripts\/bad\.mjs:/)
  })
})
