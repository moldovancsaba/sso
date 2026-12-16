import { getGdsThemePresetDocument } from '@sovereignsquad/gds-theme/server'

// WHAT: SSO's theme is the GDS `cobalt` preset, used as a fixed theme in the light scheme.
// WHY: Colours, type, radius, spacing and elevation come from one GDS preset rather than from
//      values declared in this repository. pages/_document.js renders the same document on the
//      server (html attributes, preset CSS, font stylesheets); pages/_app.js passes `theme` to
//      GdsProvider. Both must use SSO_COLOR_SCHEME, or the first paint and the hydrated page differ.
export const SSO_THEME_PRESET = 'cobalt'
export const SSO_COLOR_SCHEME = 'light'

export const ssoThemeDocument = getGdsThemePresetDocument(SSO_THEME_PRESET, { colorScheme: SSO_COLOR_SCHEME })

export const mantineTheme = ssoThemeDocument.theme
