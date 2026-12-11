// A page built in advance carries no CSP nonce, so the enforced policy would block all its scripts.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const pages = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pages(join(dir, e.name)) : [join(dir, e.name)]))

test('_app renders every page per request', () => {
  expect(readFileSync('pages/_app.js', 'utf8')).toMatch(/^App\.getInitialProps\s*=/m)
})

test('no page opts back into build-time rendering', () => {
  expect(pages('pages').filter((f) => /\bgetStatic(Props|Paths)\b[\s\S]*?\(/.test(readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '')))).toEqual([])
})
