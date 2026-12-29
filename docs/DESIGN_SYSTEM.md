# Design System Adapter

Status: Direct package adoption — no local UI authority remains  
Last updated: 2026-12-29

Design / UI / UX SSOT (authoritative):
- [GDS README](https://github.com/sovereignsquad/general-design-system/blob/main/README.md)
- [Compatibility & Releases](https://github.com/sovereignsquad/general-design-system/blob/main/COMPATIBILITY_AND_RELEASES.md)
- [Components & Patterns](https://github.com/sovereignsquad/general-design-system/blob/main/COMPONENTS_AND_PATTERNS.md)
- [Governance & Adoption](https://github.com/sovereignsquad/general-design-system/blob/main/GOVERNANCE_AND_ADOPTION.md)
- [Adoption & Migration Playbook](https://github.com/sovereignsquad/general-design-system/blob/main/ADOPTION_AND_MIGRATION_PLAYBOOK.md)
- [Compliance Toolkit](https://github.com/sovereignsquad/general-design-system/blob/main/COMPLIANCE_TOOLKIT.md)

Aligned SSOT version/date: `7.14.0 / 2026-12-29`

This file records only local adapter state, migration blockers, validation commands, and approved exceptions. The shared GDS repo is authoritative for design rules, runtime contracts, and package usage.

## Current Truth

- Canonical package names are now:
  - `@sovereignsquad/gds-theme`
  - `@sovereignsquad/gds-core`
  - `@sovereignsquad/gds-admin`
  - `@sovereignsquad/gds-eslint-config`
  - `@sovereignsquad/gds-compliance`
- Canonical import split is now:
  - `@sovereignsquad/gds-theme/client`
  - `@sovereignsquad/gds-theme/server`
  - `@sovereignsquad/gds-core/client`
  - `@sovereignsquad/gds-core/server`
  - `@sovereignsquad/gds-admin/client`
  - `@sovereignsquad/gds-admin/server`

## Current Repo State

- Current UI foundation: direct GDS runtime packages only. No local UI adapter, no local stylesheet, no local token authority.
- Current root provider wiring: [pages/_app.js](../pages/_app.js) via direct `@sovereignsquad/gds-theme/client`
- Current stylesheet: `@sovereignsquad/gds-theme/styles.css`, imported once in [pages/_app.js](../pages/_app.js). It loads the Mantine core and notifications sheets and defines every `--gds-*` role the components read.
- Current token/theme authority: the GDS `cobalt` preset, as a fixed theme in the light scheme. [lib/theme/mantineTheme.js](../lib/theme/mantineTheme.js) calls `getGdsThemePresetDocument('cobalt', { colorScheme: 'light' })` from `@sovereignsquad/gds-theme/server` and declares no colour, type, radius or shadow values of its own. [pages/_document.js](../pages/_document.js) renders the document's html attributes, preset CSS and font stylesheets on the server, so the first paint is already cobalt; [pages/_app.js](../pages/_app.js) passes its `theme` to `GdsProvider` with the same scheme. `getGdsAppearanceScript` runs in the document head with the request nonce.
- Current app root wiring: [pages/_app.js](../pages/_app.js)
- Current manifest: [gds-adoption.json](../gds-adoption.json)
- Installed runtime packages:
  - `@sovereignsquad/gds-theme@7.14.0`
  - `@sovereignsquad/gds-core@7.14.0`
  - `@sovereignsquad/gds-admin@7.14.0`

## Install Source

The npm public registry, since the 7.1.0 upgrade (2026-12-12). Every
`@sovereignsquad/gds-*` dependency, devDependency and override is the exact version
`7.14.0`, resolved from `registry.npmjs.org`; `.npmrc` has no scoped registry and CI
needs no token. The vendored tarballs under `vendor/gds/`, used since sso 5.41.0, are removed.

To upgrade GDS: set the new version on every `@sovereignsquad/gds-*` entry in
`dependencies`, `devDependencies` and `overrides`, run `npm install`, update
`gdsVersion` and `lastReviewedAt` in `gds-adoption.json`, and run `npm run verify`.

## Current Direct Consumption

- `@sovereignsquad/gds-theme/client`
  - [pages/_app.js](../pages/_app.js)
- `@sovereignsquad/gds-theme/server`
  - [lib/theme/mantineTheme.js](../lib/theme/mantineTheme.js)
- `@sovereignsquad/gds-core/client`
  - [pages/_app.js](../pages/_app.js) via `GdsToastProvider` and `GdsConfirmProvider`
  - [pages/account.js](../pages/account.js), [pages/admin/users.js](../pages/admin/users.js) and [pages/admin/oauth-clients.js](../pages/admin/oauth-clients.js) via `useGdsConfirm`; [pages/account.js](../pages/account.js), [pages/admin/users.js](../pages/admin/users.js) and [pages/admin/oauth-clients.js](../pages/admin/oauth-clients.js) via `useGdsToasts`
  - [pages/admin/callback.js](../pages/admin/callback.js) via `AccessRecoveryPanel`
  - [pages/admin/oauth-clients.js](../pages/admin/oauth-clients.js) and [pages/docs/app-permissions.js](../pages/docs/app-permissions.js) via `DocsCodeBlock`
  - [pages/data-deletion.js](../pages/data-deletion.js) and [pages/data-deletion/verify.js](../pages/data-deletion/verify.js) via `PublicFlowShell` and `InlineAlert`
- `@sovereignsquad/gds-core/server`
  - `InlineAlert`, `StateBlock` and `StatusBadge` on the auth, account, admin and consent pages
  - [pages/login.js](../pages/login.js), [pages/register.js](../pages/register.js), [pages/forgot-password.js](../pages/forgot-password.js), [pages/logout.js](../pages/logout.js), [pages/admin/index.js](../pages/admin/index.js), [pages/admin/callback.js](../pages/admin/callback.js), and [pages/admin/forgot-password.js](../pages/admin/forgot-password.js) via direct `AuthShell`
  - [pages/admin/users.js](../pages/admin/users.js) via `ProviderIdentityButtonGroup` for the "Link Facebook" / "Link Google" controls in the User Details modal
  - [pages/login.js](../pages/login.js) via `ProviderIdentityButtonGroup` (Google + Facebook; replaced the hand-rolled provider buttons as of the 6.0.0 upgrade — `pages/register.js` never actually implemented its own provider buttons, despite previously being listed in the OAuth exception's scope)
  - [pages/admin/users.js](../pages/admin/users.js) and [pages/admin/activity.js](../pages/admin/activity.js) via direct `DataToolbar`
  - every page under [pages/docs](../pages/docs) via direct `PublicShell` + `DocsPageShell`, composed from [lib/docs-shell-config.js](../lib/docs-shell-config.js)
  - [pages/index.js](../pages/index.js) via `PublicShell`, `EditorialHero`, `FeatureBand`, `ConsumerSection`, `ConsumerDashboardGrid`, `EditorialCard`, `AccentPanel`, and `CtaButtonGroup`
  - [pages/privacy.js](../pages/privacy.js), [pages/terms.js](../pages/terms.js), [pages/data-deletion.js](../pages/data-deletion.js), and [pages/test-fetch.js](../pages/test-fetch.js) via direct `PublicShell`, `PublicBrandFooter`, and `ArticleShell`
  - editorial callouts on core docs pages via `AccentPanel`
  - [pages/admin/dashboard.js](../pages/admin/dashboard.js) via `MetricCard` (user and client counts)
  - [pages/demo.js](../pages/demo.js) via `DetailFactsTable` (account facts, custom schema)
- `@sovereignsquad/gds-admin/client`
  - [pages/admin/users.js](../pages/admin/users.js)
  - [pages/admin/oauth-clients.js](../pages/admin/oauth-clients.js)
- `@sovereignsquad/gds-admin/server`
  - [lib/AdminPageHeader.js](../lib/AdminPageHeader.js), shared by the five admin pages, via `PageHeader`
  - [pages/account.js](../pages/account.js) and [pages/demo.js](../pages/demo.js) via direct `PageHeader`

## Remaining Gaps

- [pages/_app.js](../pages/_app.js) imports `@mantine/notifications` for `notifications.clean()`; GDS has no dismiss-all for toasts. It is the only direct Mantine import.
- The PIN input on `/login` keeps `styles` (see Approved Exceptions).
- `strictMode` is not set in `gds-adoption.json`. With it on and no exceptions, `gds-compliance check` reports 11 findings, none of them in rendered UI: `strict.access.local-auth-wrapper` on the server modules `lib/accountLinking.mjs`, `lib/auth/facebook.mjs`, `lib/facebook.mjs`, `lib/google.mjs` and on sample code in `pages/docs/security/permissions.js`, and `strict.browser-dialog` on tests that hold `javascript:alert(1)` as an attack string.

## Local Adapter Inventory

None. `components/DocsLayout.js` was the last entry and is deleted; the `components/`
directory no longer exists. Docs routes compose `PublicShell` and `DocsPageShell`
directly, sharing shell props through [lib/docs-shell-config.js](../lib/docs-shell-config.js) —
which is configuration data (navigation sections, brand, footer slots), not a UI adapter.

## Board-Aligned Implementation Notes

- The local adapter inventory is empty. `styles/globals.css` is deleted as well, so there is no local token or stylesheet authority left to drift back toward.

## Known Component Gaps

- `PasswordInput` with `leftSection`: the theme's input rule overrides the inner field's padding in 7.14.0, so the icon covers the text. The password fields use no left icon.
- `AdminTextInput` does not show the required marker on its label.
- `StatusBadge` shrinks and cuts its label inside a narrow table column; the user table sets a minimum width around it.
- Provider button layout: `ProviderIdentityButton` places its label at the far edge of the button, away from the provider mark (sovereignsquad/general-design-system#1112). `variant` and `size` are forbidden customizations here, so the fix belongs in GDS.

## Approved Exceptions

| Scope | Reason | User impact | Removal condition |
|-------|--------|-------------|-------------------|
| PIN input on `/login` | `styles.input` sets `textAlign` and a raw `0.3em` `letterSpacing`, which have no prop and no token | none — digits are centred and spaced | GDS one-time-code input, or TextInput props for both |

The row is declared in `gds-adoption.json` `approvedExceptions` with owner `sso-platform` and review date 2027-03-19; `npm run gds:validate-manifest` and `npm run gds:check` run in CI.

Closed this pass: the docs/editorial shell exception — the last five pages moved to `PublicShell` + `DocsPageShell`, `components/DocsLayout.js` is deleted, and `styles/globals.css` went with it.

Closed previously: OAuth provider buttons — replaced with canonical `ProviderIdentityButtonGroup` (Google + Facebook, both natively supported by the shipped provider registry). No custom provider CTA styling remains.

## Advanced Package Items Usable Now

These are already present in the published package line and can be adopted in this repo without requesting new GDS features:

- Public/editorial:
  - `EditorialHero`
  - `FeatureBand`
  - `ConsumerSection`
  - `ConsumerDashboardGrid`
  - `EditorialCard`
  - `CtaButtonGroup`
  - `AccentPanel`
  - `SectionPanel`
- Documentation/content:
  - `ArticleShell`
  - `DocsPageShell`
  - `SimpleDataTable`
  - `PlaceholderPanel`
- Forms/media:
  - `FormField`
  - `MediaField`
  - `MediaCard`
  - `AccessSummary`
- Admin/data:
  - `FilterDrawer`
  - `StatsSection`
  - `DataTable`
  - `ResponsiveDataView`
  - `EditorScaffold`

Current repo usage proves the public/editorial family is viable on this runtime line. The next low-risk adoptions should come from the documentation/content and admin/data families, not from new local one-off patterns.

## Rules For This Repo

- Import UI parts and icons from `@sovereignsquad/*` only; `__tests__/gds-ui-imports.test.mjs` fails on `@mantine/core` and `@tabler/icons-react`.
- Admin pages take their header and navigation from [lib/AdminPageHeader.js](../lib/AdminPageHeader.js).
- Give buttons and fields `size="md"` (44px).
- Do not add new old-placeholder package references.
- Prefer direct `@sovereignsquad/*` imports when a stable package contract already exists.
- Do not create a second local token or provider authority.
- Keep local wrappers thin and temporary.
- Prefer deleting mirrored local contracts family-by-family once direct package imports are actually viable.

## Validation

- `npm run lint` (the GDS config — `eslint.config.mjs` re-exports `eslint.gds.config.mjs`; the former separate `lint:gds` script was an identical duplicate)
- `npm run gds:validate-manifest`
- `npm run gds:check`
- `npm run build`
- `npm run check:docs`

`npm run lint` has no GDS rule switched off for any page or test.

## Next Migration Step

Replace the PIN `TextInput` once GDS ships a one-time-code input, and set `strictMode` once the false positives above are fixed in GDS.
