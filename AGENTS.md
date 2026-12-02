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

**Script rules (enforced by `npm run guard:repo`):**
- Every script under `scripts/` (including `scripts/migrations/`) that writes to MongoDB — a direct
  write call, `createIndex`, or a `lib/` writer such as `registerClient` or `createMagicToken` —
  imports the write guard and is a **dry run unless `--apply`** is passed.
- `deleteMany`, collection drops and `replaceOne` are banned in `scripts/`. Removal is a
  field-scoped marker (for example `status: 'disabled'` with `mergedInto` / `mergedAt`).
- No password literals and no hardcoded identities: e-mail addresses and client ids come from
  arguments or the documented `SSO_` variables. New client secrets go to an owner-only
  `.<name>-client-secret.local` file (or `SSO_SECRET_OUT`), never to stdout.
- New scripts follow `scripts/revoke-sessions-before.mjs`: export the main function with
  `guardOptions` (so tests can inject a fake database) and run only when executed directly.
- Running one with `--apply` against production needs the owner's yes on the dry-run target and
  counts first (`CLAUDE.md` Section 5), every time.

`--apply` prints the target host and database and asks for the database name to be typed (or
`--confirm-db=<name>` when stdin is not a terminal), writes an EJSON backup (mode 600,
`/Users/Shared/Projects/_backups/`, override with `SSO_BACKUP_DIR`) before the first write, allows
field-scoped `$set` / `$unset` and `insertOne` only, and verifies every touched document afterwards.
The target is `SSO_MONGODB_URI` / `SSO_MONGODB_DB` from the environment, else from `.env.local`,
else `.env` (the guard prints which). Exit codes: 0 ok, 1 refused or verify mismatch, 2 usage, 3
target unreachable. Every command below is shown as its dry run; add `--apply` to write.

- Undo any guarded run from its backup: `node scripts/restore-write-backup.mjs --restore=<backup.ejson>`
- End every public session created before a time (once, after the session-token log exposure): `node scripts/revoke-sessions-before.mjs --before=<ISO Ready time of the fix deployment>`
- Bootstrap the legacy admin user: `SSO_NEW_ADMIN_TOKEN=<32-hex-token> node scripts/bootstrap-admin.mjs --email=<admin e-mail>`
- Bootstrap the internal admin OAuth client: `node scripts/bootstrap-admin-client.mjs`
- Create a Google-login legacy admin user: `node scripts/create-google-admin.mjs --email=<e-mail> --name="<Full Name>"`
- Upsert a legacy admin user: `SSO_UPSERT_EMAIL=<e-mail> SSO_UPSERT_PASSWORD=... node scripts/upsert-admin-user.mjs`
- Migrate legacy admin users into the unified permission system: `node scripts/migrate-admins-to-unified-system.mjs`
- Generate an admin magic link: `SSO_NEW_MAGIC_EMAIL=<email> node scripts/generate-magic-link.mjs` (the link is created only with `--apply`)
- Grant admin dashboard access: `node scripts/grant-admin-access.mjs <email> [admin|super-admin]` (or `SSO_ADMIN_EMAIL=<email>`).
  Note: `admin` is the canonical runtime role; `super-admin` is accepted only as a legacy compatibility input.
- Grant admin dashboard permission through app permissions: `SSO_EMAIL=<email> node scripts/grant-admin-permission.mjs`
- Grant app access for a user: `node scripts/grant-app-access.mjs <userEmail> <clientId> [role]`
- Give one user the owner role on every OAuth client: `node scripts/set-owner-all-clients.mjs --email=<owner e-mail>`
- Rotate an OAuth client secret: `node scripts/regenerate-client-secret.mjs <client_id>` (the new secret goes to a mode-600 file)
- Machine-to-machine enablement across OAuth clients: `SSO_M2M_CLIENTS=name1,name2 node scripts/enable-m2m-clients.mjs`.
  A bare run only surveys and strips undefined scopes. Strip machine access from a client:
  `SSO_REVOKE_M2M="name-a,name-b" node scripts/enable-m2m-clients.mjs`. Revocation wins over the
  eligibility pass, so a named client is never re-granted in the same run. Never grants
  `client_credentials` to a public client, and refuses to run on a checkout where the scope
  (`SSO_M2M_SCOPE`, default `manage_permissions`) is not registered. (`SSO_DRY_RUN` is gone; only `--apply` writes.)
- Register machine clients: `node scripts/register-try-on-client.mjs`, `node scripts/register-management-staff-agent-client.mjs`,
  `node scripts/register-openclaw-worker-client.mjs`. Each refuses if the client already exists and
  writes the secret to a mode-600 file (override with `SSO_SECRET_OUT`) rather than stdout. The
  last two refuse to run on a checkout where their scopes are not registered — `allowed_scopes` is
  not validated at registration time, so without that guard they would create a client that
  looks correct but can never obtain a token.
- Register app clients: `node scripts/register-messmass-client.mjs`, `node scripts/register-fanmass-client.mjs`,
  `node scripts/register-amanoba-client.mjs`, `node scripts/register-camera-client.mjs --client-id=<id>`,
  `node scripts/add-launchmass-prod-client.mjs --client-id=<id>`.
- Merge duplicate public accounts by e-mail (re-points app permissions, disables and marks duplicates, deletes nothing): `node scripts/merge-duplicate-users.mjs`
- Merge duplicate public accounts with their social providers, sessions and tokens (disables and marks duplicates, deletes nothing): `node scripts/merge-duplicate-accounts.mjs`
- Disable PIN verification in the database settings: `node scripts/disable-pin.mjs`
- Historical migrations (`scripts/migrations/`): `2025-10-06-add-require-pkce-field.mjs`, `2025-10-04-add-email-verified-and-reset-tokens.mjs`,
  `2025-01-14-grant-superadmin-launchmass-access.mjs --client-id=<id>`, `2025-01-13-multi-app-permissions.mjs --superadmin=<e-mail> [--app=<client_id>:<name>]`.

### Other scripts (no database writes)

- Check a user record: `node scripts/check-user.mjs <email>`
- Verify an OAuth client configuration: `node scripts/verify-oauth-client.mjs <client_id>`
- Verify a stored OAuth client secret against a plaintext secret: `node scripts/verify-client-secret.mjs <client_id> <plaintext_secret>`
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
