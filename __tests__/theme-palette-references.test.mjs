/**
 * Every Mantine palette a page names must exist in the theme. An unknown name such as a
 * removed `brand` ramp does not fail at build or render time: Mantine falls back to a
 * different fill and the page silently changes colour.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { mantineTheme } from '../lib/theme/mantineTheme.js'

const ROOT = new URL('..', import.meta.url).pathname
const SCAN_DIRS = ['pages', 'lib']

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(js|jsx|mjs)$/.test(name) ? [path] : []
  })
}

const PATTERNS = [
  /\b(?:color|c|bg)=["']([a-z][a-zA-Z]*)(?:\.\d)?["']/g,
  /--mantine-color-([a-z][a-zA-Z]*)-(?:\d|filled|light|outline|text)/g,
]

// Mantine values that are not palette names.
const NON_PALETTE = new Set(['white', 'black', 'dimmed', 'bright', 'inherit', 'transparent', 'currentColor', 'anchor', 'body', 'text', 'error', 'placeholder', 'default'])

function paletteReferences() {
  const refs = []
  for (const dir of SCAN_DIRS) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of PATTERNS) {
        for (const match of source.matchAll(pattern)) {
          if (!NON_PALETTE.has(match[1])) refs.push({ file: relative(ROOT, file), name: match[1] })
        }
      }
    }
  }
  return refs
}

describe('theme palette references', () => {
  it('finds references to check', () => {
    expect(paletteReferences().length).toBeGreaterThan(0)
  })

  it('names only palettes the theme defines', () => {
    const palettes = new Set(Object.keys(mantineTheme.colors))
    const unknown = paletteReferences().filter((ref) => !palettes.has(ref.name))
    expect(unknown).toEqual([])
  })

  it('the primary colour is a defined palette', () => {
    expect(Object.keys(mantineTheme.colors)).toContain(mantineTheme.primaryColor)
  })
})
