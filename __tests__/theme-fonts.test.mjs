import { ssoFontStylesheetUrls, ssoThemeDocument } from '../lib/theme/mantineTheme.js'

const linked = ssoFontStylesheetUrls.flatMap((url) => new URL(url).searchParams.getAll('family').map((family) => family.split(':')[0]))

test.each(['body', 'display', 'mono'])('the page links a stylesheet for the %s typeface', (role) => {
  const [, stack] = ssoThemeDocument.css.match(new RegExp(`--gds-font-family-${role}:([^;]+);`))
  expect(linked).toContain(stack.split(',')[0].replace(/"/g, '').trim())
})
