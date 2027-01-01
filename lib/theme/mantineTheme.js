import { GDS_STATIC_FONT_LANE, getGdsThemePresetDocument, resolveGdsFontLane } from '@sovereignsquad/gds-theme/server'

// WHAT: SSO's theme is the GDS `cobalt` preset, used as a fixed theme in the light scheme.
// WHY: Colours, type, radius, spacing and elevation come from one GDS preset rather than from
//      values declared in this repository. pages/_document.js renders the same document on the
//      server (html attributes, preset CSS, font stylesheets); pages/_app.js passes `theme` to
//      GdsProvider. Both must use SSO_COLOR_SCHEME, or the first paint and the hydrated page differ.
export const SSO_THEME_PRESET = 'cobalt'
export const SSO_COLOR_SCHEME = 'light'

export const ssoThemeDocument = getGdsThemePresetDocument(SSO_THEME_PRESET, { colorScheme: SSO_COLOR_SCHEME })

// WHAT: Every stylesheet the preset's fonts need, GDS's static lane (Inter) included.
// WHY: The GDS stylesheet loads that lane with an @import. Next.js bundles other rules in front of
//      it, and a browser ignores an @import that is not at the start of a stylesheet.
export const ssoFontStylesheetUrls = [
  resolveGdsFontLane(GDS_STATIC_FONT_LANE).cssImportUrl,
  ...ssoThemeDocument.fontStylesheetUrls,
]

// WHAT: A button that names no size is `md`, 44 px high.
// WHY: The buttons the design system draws itself (Cancel and Confirm in a question) took its `sm`,
//      36 px, which is too small for a finger. Pages already ask for `md`.
const { Button } = ssoThemeDocument.theme.components

export const mantineTheme = {
  ...ssoThemeDocument.theme,
  components: {
    ...ssoThemeDocument.theme.components,
    Button: { ...Button, defaultProps: { ...Button.defaultProps, size: 'md' } },
  },
}
