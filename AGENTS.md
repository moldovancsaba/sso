# AGENTS.md

Operating rules for AI coding assistants working in this repo live in
[`CLAUDE.md`](CLAUDE.md) (branding policy, quality gate, pre-authorized operations,
environment quirks). This file is the command reference; keep it in sync with
`CLAUDE.md` Section 8 and with the real `package.json` scripts.

This repo has no `HANDOVER.md` (the stale one was removed in 5.39.2) — `CLAUDE.md` fills
that role. Current state and open work live in `docs/TASKLIST.md`, `docs/ROADMAP.md`, and
`docs/CHANGELOG.md`; the runtime contract in `docs/README.md` and `docs/ARCHITECTURE.md`.

## Repo Workflows

### Root app

**Requires Node 24.x.** `engines.node` is `24.x` with `engine-strict=true`, so on any
other major version every command below fails at install time with `EBADENGINE`.
`.nvmrc` pins the version; see `CLAUDE.md` Section 7.1 for why 24.x and for the Vercel
deprecation dates behind it.

- Install dependencies: `npm install`
- Bootstrap local env from the example file: `npm run setup`
- Start development server: `npm run dev` (Next.js on port `5500`)
- Build production app: `npm run build`
- Start production server: `npm run start`
- Run lint: `npm run lint`
- Run type checks: `npm run type-check`
- Run tests: `npm test`
- Run repository guardrails: `npm run guard:repo`
- Check environment variable names (`SSO_` prefix, documented in `.env.example`): `npm run check:env`
- Run documentation maintenance checks: `npm run check:docs`
- Run the full pre-push/pre-merge gate (lint + type-check + test + build + guardrails + env names + docs + GDS manifest/compliance): `npm run verify`
- Test MongoDB connection: `npm run test-connection`
- Sync versioned docs after a version bump: `npm run sync:version` — do not run unmodified; it also rewrites historical `v5.x.x` headers in `docs/RELEASE_NOTES.md` (see `CLAUDE.md` Section 4)

## Verified Operational Commands

### Guarded database writes (`scripts/lib/writeGuard.mjs`)

Scripts built on the write guard are a dry run by default. `--apply` prints the target host and
database and asks for the database name to be typed (or `--confirm-db=<name>` when stdin is not a
terminal), writes an EJSON backup (mode 600, `/Users/Shared/Projects/_backups/`, override with
`SSO_BACKUP_DIR`) before the first write, allows field-scoped `$set` / `$unset` only, and verifies
every touched document afterwards. Exit codes: 0 ok, 1 refused or verify mismatch, 2 usage, 3
target unreachable. Running one with `--apply` against production needs the owner's yes on the
dry-run counts first.

- End every public session created before a time (once, after the session-token log exposure): `node scripts/revoke-sessions-before.mjs --before=<ISO Ready time of the fix deployment>` (dry run), then add `--apply`. Undo: `node scripts/revoke-sessions-before.mjs --restore=<backup.ejson> --apply`.
- Undo any guarded run from its backup: `node scripts/restore-write-backup.mjs --restore=<backup.ejson>` (dry run), then add `--apply`.

### Other scripts

- Bootstrap the legacy admin user: `SSO_NEW_ADMIN_TOKEN=<32-hex-token> node scripts/bootstrap-admin.mjs`
- Bootstrap the internal admin OAuth client: `node scripts/bootstrap-admin-client.mjs`
- Migrate legacy admin users into the unified permission system: `node scripts/migrate-admins-to-unified-system.mjs`
- Generate an admin magic link: `SSO_NEW_MAGIC_EMAIL=<email> node scripts/generate-magic-link.mjs`
- Check a user record: `node scripts/check-user.mjs <email>`
- Grant admin dashboard access: `node scripts/grant-admin-access.mjs <email> [admin|super-admin]`
  Note: `admin` is the canonical runtime role; `super-admin` is accepted only as a legacy compatibility input.
- Alternative grant-admin invocation: `SSO_ADMIN_EMAIL=<email> node scripts/grant-admin-access.mjs`
- Grant admin dashboard permission through app permissions: `SSO_EMAIL=<email> node scripts/grant-admin-permission.mjs`
- Grant app access for a user: `node scripts/grant-app-access.mjs <userEmail> [clientId] [role]`
- Verify an OAuth client configuration: `node scripts/verify-oauth-client.mjs <client_id>`
- Verify a stored OAuth client secret against a plaintext secret: `node scripts/verify-client-secret.mjs <client_id> <plaintext_secret>`
- Preview machine-to-machine enablement across OAuth clients: `node scripts/enable-m2m-clients.mjs`
- Apply it: `SSO_DRY_RUN=false node scripts/enable-m2m-clients.mjs` (add `SSO_M2M_CLIENTS=name1,name2` to narrow it).
- Strip machine access from a client: `SSO_REVOKE_M2M="name-a,name-b" SSO_DRY_RUN=false node scripts/enable-m2m-clients.mjs`.
- Register the try-on machine client: `node scripts/register-try-on-client.mjs`. Refuses if the client already exists, and writes the secret to a mode-600 file rather than stdout so it never reaches terminal history or CI logs.
  Revocation wins over the eligibility pass, so a named client is never re-granted in the same run.
  Previews by default, unlike the older scripts here, because it writes production auth
  config. Never grants `client_credentials` to a public client, and refuses to run on a
  checkout where `manage_permissions` is not a registered scope.
- Register the management staff agent: `node scripts/register-management-staff-agent-client.mjs`.
  Requires `SSO_MONGODB_URI`. Grants `client_credentials` and `management:staff` and nothing
  else, refuses if the client already exists, and refuses to run on a checkout where
  `management:staff` is not a registered scope — `allowed_scopes` is not validated at
  registration time, so without that guard it would create a client that looks correct but
  can never obtain a token. Writes the secret to a mode-600 file (override with
  `SSO_SECRET_OUT`) rather than stdout, so it never reaches terminal history or CI logs.
- Preview duplicate public-account merges by email: `SSO_DRY_RUN=true node scripts/merge-duplicate-accounts.mjs`
- Apply duplicate public-account merges by email: `node scripts/merge-duplicate-accounts.mjs`
- Test email delivery configuration: `node scripts/test-email-config.mjs <email>`

## Auth gates — the one rule that keeps being broken

Two admin session models are live at once. `getAdminUser(req)` reads only the legacy
`admin-session` cookie, which **no current login path issues** — everyone signing in through the
admin UI gets a `public-session` cookie plus an `sso-admin-dashboard` app permission instead. A
gate written against `getAdminUser` looks correct, reviews clean, and rejects every real admin.

- API routes: `requireUnifiedAdmin(req, res)` from `lib/auth.mjs`.
- Page `getServerSideProps` gates and multi-auth endpoints: `resolveAdminIdentity(req)` from
  `lib/auth.mjs`.
- Client-side logout: `revokeAllSessions()` from `lib/adminAuthFlow.js`. Never hand-roll one —
  `DELETE /api/admin/login` alone returns `200` while leaving the admin fully signed in.
- A page's gate must accept exactly what its data API accepts, or the page and `/admin` will
  bounce the browser between them forever.

`npm run guard:repo` fails if `getAdminUser` appears outside `lib/auth.mjs`. Full detail:
[`docs/ARCHITECTURE.md` → Session Models](docs/ARCHITECTURE.md).

## Notes

- Root app env defaults live in [`.env.example`](.env.example).
- The repo contains many one-off scripts under [`scripts/`](scripts); add them here only after their invocation is verified in code or docs.
- Authoritative Design/UI/UX SSOT lives in [general-design-system](https://github.com/sovereignsquad/general-design-system).  
- `docs/DESIGN_SYSTEM.md` tracks this repo’s local adapter state, migration progress, and local implementation notes, and is not the canonical rule source.
