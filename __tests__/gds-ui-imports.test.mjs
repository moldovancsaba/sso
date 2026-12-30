/**
 * Pages and shared UI take their components and icons from GDS. ESLint and the compliance check
 * accept a direct Mantine or Tabler import outside strict mode, so this test refuses it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname

function sources(dir) {
  return readdirSync(join(ROOT, dir), { recursive: true })
    .filter((name) => /\.m?js$/.test(name))
    .map((name) => join(dir, name))
}

describe('GDS UI imports', () => {
  it('no page or library file imports Mantine core or Tabler icons directly', () => {
    const direct = [...sources('pages'), ...sources('lib')].filter((file) =>
      /from ['"](?:@mantine\/core|@tabler\/icons-react)['"]/.test(readFileSync(join(ROOT, file), 'utf8')))
    expect(direct).toEqual([])
  })
})
