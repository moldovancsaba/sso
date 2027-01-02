# Architecture — SSO

Version: 5.56.0

Last updated: 2026-10-23T15:36:00.000Z

## Stack

- Next.js Pages Router
- Node.js 24.x
- MongoDB Atlas

## Design System Boundary

- Design, UI, and UX governance is defined in the [general-design-system repo](https://github.com/sovereignsquad/general-design-system), which is the only authoritative SSOT.
- [docs/DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) is local implementation tracking for this repo (non-authoritative).
- Current local CSS modules and `styles/globals.css` are implementation artifacts, not the long-term design SSOT
- Future UI work should migrate this repo toward the Mantine-first contracts in that shared directory

## Canonical Runtime Model

### Admin users
- Collection: `users`
- Canonical role: `admin`
- Legacy `super-admin` values are normalized to `admin`
- Legacy session cookie: `admin-session`
- Legacy session storage: `adminSessions`
- Current admin UI authorization uses a public session plus an `sso-admin-dashboard` app permission; the legacy cookie above is still accepted but is no longer issued by any login path. See **Session Models** below before writing an auth gate
- Admin access ends 12 hours after the real sign-in, in both session models. Admin APIs then answer `401 REAUTH_REQUIRED`, and `/api/oauth/authorize` sends the admin client's request to the login page with a message, so the pages cannot go round in a circle
- High-risk unified-admin mutations require recent authentication; default freshness window is 15 minutes unless `SSO_ADMIN_FRESH_AUTH_WINDOW_MS` overrides it
- The admin UI handles `REAUTH_REQUIRED` by returning the operator to `/admin`, preserving the current admin route, and resuming at that route after OAuth login completes

### Public users
- Collection: `publicUsers`
- Global roles used in public auth flows: `user`, `admin`
- Session cookie: `public-session`
- Session storage: `publicSessions` with hashed token storage
- Session end: 30 days after the real sign-in, however often the session is used
- Elevated admin actions on the unified public-session path require the session fingerprint to continue matching the current request

### OAuth clients
- Collection: `oauthClients`
- Statuses: `active`, `suspended`
- PKCE with S256 is required for public clients, for clients with `require_pkce` and for the admin sign-in (`lib/oauth/pkce.mjs`). The admin pages keep the verifier in the browser tab (`lib/adminAuthFlow.js`); a callback without it starts the sign-in again at `/admin`
- Supported grants in the current codebase are authorization code, refresh token, and client credentials
- `client_credentials` issues a token with no user context: no `sub` claim, no refresh token, no ID token. `validateAccessToken()` resolves such a token to `userId: null`, so it can never satisfy a user-identity comparison
- Machine clients should be registered one per automated caller, with no redirect URIs, since revocation and audit are per-client

### OAuth client branding

Each `oauthClients` document carries a `branding` sub-document — `null` by default, set only
through the versioned write path `updateClientBranding()` (`lib/oauth/branding.mjs`), to
which `updateClient()` (`lib/oauth/clients.mjs`) delegates any `branding` key before
applying the flat fields:

```
branding: null | {
  logo_asset_id: string | null,
  primary_color: string | null,   // "^#[0-9a-fA-F]{6}$", WCAG-contrast-gated at write time
  accent_color: string | null,    // same format/gate as primary_color
  welcome_text: string | null,    // plain text, <= 280 chars, tags/entities stripped
  custom_css: string | null,      // content-validated at write time by validateBranding() (gds-core validateCreatorCss)
  css_status: 'clean' | 'rejected' | null,
  css_diagnostics: string[] | null,
  version: integer,               // starts at 1 on first write
  updated_at: string,             // ISO 8601, server-set
  updated_by: string,             // admin user id, server-set
}
```

Writes go through `PATCH /api/admin/oauth-clients/{clientId}` with an additive `branding`
object and a required `expected_version`, using optimistic concurrency: the update is an
atomic `findOneAndUpdate` filtered on the client's current `branding.version`, so two admins
editing branding at once get a `409` on the second write rather than a silent overwrite.

Every write touching `custom_css`, `primary_color`, or `accent_color` passes through
`validateBranding()` (`lib/oauth/brandingValidation.mjs`) before `updateClientBranding()`
persists anything:

- **`custom_css`** is validated by composing `@sovereignsquad/gds-core`'s own
  `validateCreatorCss` — the same policy `CreatorThemeBoundary` enforces at render time.
  This module does not reimplement any part of that policy; it only normalizes the result
  shape and scopes when the check runs. An empty or whitespace-only value is treated as "no
  custom CSS", not as CSS to validate.
- **`primary_color`/`accent_color`** must independently clear a 3.0:1 WCAG AA
  (SC 1.4.11, UI-component threshold) contrast ratio against both of this service's resolved
  GDS theme colors — the background and the default text color, read from `mantineTheme` in
  `lib/theme/mantineTheme.js` rather than duplicated as a second literal anywhere. The check
  runs whenever either color field is touched, evaluated as the *effective* pair (the
  patched value where given, the current stored value otherwise), so changing only one color
  per request cannot bypass the gate. A 4.5:1 normal-text threshold is implemented and
  exported (`NORMAL_TEXT_THRESHOLD`) but not applied here, since neither color renders
  paragraph-length text today.
- A rejection from either check produces the same outcome shape
  (`css_status: 'rejected'`, `css_diagnostics: [...]`) and an HTTP `422` from the PATCH
  endpoint — deliberate field reuse, not a naming accident: these two fields are the general
  branding-validation outcome for a write, not solely a CSS-specific status. HTTP `400` is
  reserved for a malformed request (missing `expected_version`, an empty patch); `422` is for
  a well-formed request whose submitted values were refused. A rejected write changes
  **nothing** in the stored document — no field, no `version` increment — so `css_status`/
  `css_diagnostics` as stored always reflect the last *successful* write; the
  `'rejected'`/diagnostics pairing appears only in the `422` response body as request-scoped
  admin feedback and never lands in MongoDB. `css_status` and `css_diagnostics` are
  server-computed outcomes: a caller cannot set them directly on a PATCH (rejected at both
  the field-validator level and stripped before merge in the API handler), which closes off
  self-certifying hostile CSS as `'clean'`.
- `logo_asset_id` is trusted, pre-validated pass-through here — this module performs only a
  structural check on it; the asset-upload pipeline that produces it is separate, later work
  (moldovancsaba/sso#99).

A client with `branding: null` renders identically to the pre-existing generic login,
register, and consent experience — branding is additive, never required.

### Multi-domain clients (`preserve_initiating_origin`)

One application served on several domains belongs on **one** OAuth client, with every
domain's callback registered on it — that keeps all users in a single account pool. Because
`redirect_uri` is a per-request parameter that the SSO exact-matches and honours verbatim,
an application only has to send its own current host to have users stay on the domain they
arrived at. **That is the correct fix and needs nothing from this service.**

`preserve_initiating_origin` (default `false`) is the safety net for an application that is
not yours to change — one that builds `redirect_uri` from a build-time constant and so
sends every user to a single domain. When it is set:

- `/api/oauth/authorize` reads the initiating origin from `Referer` and, if the client has a
  registered redirect URI at that origin **with the same path** as the requested one,
  delivers there instead. Anything uncertain — no `Referer`, unparseable, no such registered
  URI — leaves the request untouched. A swap can therefore only ever resolve to a URI an
  admin already registered on that same client; it cannot become an open redirect.
- The token endpoint additionally accepts a `redirect_uri` that is a sibling origin of the
  one the code was bound to, since such an application repeats the value it sent rather than
  the one it was redirected to. Confined to two callbacks on the same client differing only
  by origin; the code is already bound to the client, the client authenticates with its
  secret, and PKCE binds the code to the browser that began the flow.
- Registration and update reject the flag unless the client has redirect URIs on at least
  two distinct origins, so it cannot be set where it would silently do nothing.

Why it is a net rather than the fix: `Referer` is the only signal a top-level cross-site GET
navigation carries, and a `no-referrer` policy removes it. Under that policy the flow falls
back to today's behaviour. Treat this as cover while the application is corrected, not as a
permanent substitute.

Symptom this exists for: the application writes its OAuth state and PKCE verifier in a
cookie on the domain the user started on, then names a callback on the other domain. The
callback cannot read that cookie, so sign-in fails; retrying from the second domain works
and strands the user under the wrong brand.

### App permissions
- Collection: `appPermissions`
- Canonical roles: `none`, `user`, `admin`
- Canonical statuses: `pending`, `approved`, `revoked`
- Access is granted only when status is `approved` and role is not `none`
- Legacy records are normalized at read/write time:
  - `active` -> `approved`
  - `guest` -> `none`
  - `owner`, `superadmin`, `super-admin` -> `admin`

## Session Models — read this before writing any auth gate

Two admin session models are live at the same time. Almost every admin bug in this codebase's
recent history has been a gate that knew about only one of them.

| | Legacy | Current |
|---|---|---|
| Cookie | `admin-session` | `public-session` |
| Issued by | `POST /api/admin/login` (email + password) | OAuth: `/admin` → `/api/oauth/authorize` → `/admin/callback` → `complete-oauth-login` |
| Storage | `adminSessions` | `publicSessions` |
| Admin rights from | `users.role === 'admin'` | `appPermissions` grant for `sso-admin-dashboard` |
| Read by | `getAdminUser(req)` | `readAdminGrant(req, res)`; `ended` is true after the 12 hours |

**Anyone signing in through the admin UI today gets the current model and no `admin-session`
cookie at all.** A gate written against `getAdminUser` therefore rejects every real admin while
looking perfectly correct in review and passing every test that mocks a legacy session.

### The rules

1. **Never call `getAdminUser` outside `lib/auth.mjs`.** `npm run guard:repo` fails the build if
   you do. It is not deprecated — it is the legacy half of a two-half answer.
2. **API routes: `requireUnifiedAdmin(req, res)`** (`lib/auth.mjs`). Handles the origin check,
   the 401/403 responses, and freshness/binding requirements.
3. **Everything else — page `getServerSideProps` gates, multi-auth endpoints where an admin
   session is one accepted path among several: `resolveAdminIdentity(req)`** (`lib/auth.mjs`).
   Returns `{model, user, session}` or `null`, accepting either model.
4. **A page's gate must accept exactly what its data API accepts.** When they disagree and the
   page redirects to `/admin` on failure, you get an infinite loop: `/admin` finds the session
   perfectly valid, re-authorizes instantly, and sends the browser straight back to the page
   that just rejected it. This is what happened to `/admin/activity`.
5. **Logging out means revoking both models.** Client code calls `revokeAllSessions()` from
   `lib/adminAuthFlow.js`; never hand-roll a logout from one endpoint. `DELETE /api/admin/login`
   clears only `admin-session` and returns `200` when there was nothing to clear, so a
   half-logout looks exactly like a successful one — the admin stays signed in and no error is
   ever shown.

### Why this keeps happening

The migration to the unified model was done with a script (`scripts/convert-to-unified-admin.sh`,
since removed) that globbed only `pages/api/admin/**`. Every legacy gate outside that directory
survived untouched: page-level gates, `/api/users/*`, `/api/resource-passwords`, and all four
copies of the logout handler. The guardrail in rule 1 exists because the next such omission
should fail CI rather than wait for someone to notice they cannot sign out.

## Main Flows

### Admin authentication
1. Preferred admin UI path starts at `/admin`, which launches an OAuth flow for `sso-admin-dashboard`
2. Successful admin OAuth login creates a public session and checks `appPermissions` for admin access
3. `GET /api/admin/session` validates that admin access, and still supports legacy `admin-session` users
4. Sensitive admin mutations may require recent authentication and can return `REAUTH_REQUIRED`
5. Sensitive unified-admin mutations also reject unbound or stale legacy public sessions and force re-auth to refresh the session binding
6. "Recent" is the time of the real sign-in (`authenticatedAt` of the session). An authorization code carries it as `auth_time`, and `POST /api/admin/complete-oauth-login` copies it. Exchanging a code is not a sign-in. To sign in again, send `prompt=login` to `/api/oauth/authorize`: it always shows the login page. After the sign-in the prompt is dropped (`lib/oauthContinuation.mjs`), so it is asked once

### Public authentication
1. User authenticates with password, magic link, PIN, Google, or Facebook
2. Server creates a `public-session`
3. Raw session token is stored in the cookie, hashed token is stored in `publicSessions`
4. Registration (`POST /api/public/register`) answers `202 {status:"check_email"}` for every address and signs nobody in. A new account gets `emailVerified: false` and an e-mailed link that confirms the address and signs in; an address that has an account gets an e-mail that says so, and the account does not change. `POST /api/public/resend-verification` sends the link again, with the same answer for every address. The link works for `SSO_EMAIL_VERIFICATION_TOKEN_TTL` seconds (default 24 hours)
5. Login code (PIN): while a code is pending, a password sign-in asks for it again, also after it has expired. It ends when a sign-in with the code is finished, or when the code could not be e-mailed. `loginCount` goes up once per finished sign-in. `POST /api/public/resend-pin` sends a new code (the password is checked again; at most 5 codes in 15 minutes) and the older code stops working
6. Forgotten password: `POST /api/public/forgot-password` e-mails a single-use link to `/reset-password`; the old password works until the link is used. `POST /api/public/reset-password` sets the new one, ends every session and refresh token of the user and answers `{success, sessionsRevoked}`. Changing the password on the account page does the same but keeps the current session
7. Password sign-in has one refusal, `401 invalid_credentials`, for an unknown address, a wrong password and an account without a password, after the same work. With the right password an account with `emailVerified: false` answers `403 email_not_verified`
8. `emailVerified: true` means that a person proved the inbox: with an e-mailed link, a code, a password reset or a Google account whose address Google checked. Accounts from before this rule have no value; they sign in as always, and `email_verified` is `false` in the ID token and userinfo until the person uses one of these ways (`lib/emailOwnership.mjs`)
9. E-mailed links open the page `/magic-link` (`kind=public|admin|admin-script`). Opening it uses nothing up; its button sends `POST /api/public/magic-login`, `/api/admin/magic-login` or `/api/admin/magic-link`, which uses the link up in one step (`lib/magic.mjs`). The answer is `200 {ok, redirect}`, `410 already_used` or `expired`, or `400 invalid_token`. The earlier GET addresses redirect to the page
10. Google and Facebook (`lib/socialSignIn.mjs`): a provider account that is connected opens the same account. Otherwise Google connects by e-mail address when Google checked the address; an account whose own address was not confirmed then loses its password and its other sessions, and the person gets an e-mail. Facebook connects only through a link sent to the address of the account (30 minutes). An ordinary sign-in link on an account with `emailVerified: false` removes its password in the same way
11. When the mail service is down, the registration, forgotten-password and magic-link forms answer `503 email_failed`, for known and unknown addresses alike

### OAuth authorization
1. Client starts at `/api/oauth/authorize`
2. Server validates client and request shape
3. User authenticates if needed
4. Server checks or creates per-app permission state
5. Approved users continue through consent and code issuance. Without a stored consent covering the scopes (or with `prompt=consent` / `select_account`), authorize stores the validated request in `authorizationRequests` and redirects to `/oauth/consent?request_id=<id>` (see "Consent from a stored request")
6. Client exchanges code at `/api/oauth/token`
7. ID token returns identity claims; app-specific authorization remains a separate permission concern

8. The user sees the apps they allowed on the account page (`GET /api/public/authorizations`, from `userConsents`). `DELETE /api/public/authorizations/{clientId}` revokes the consent, ends that app's refresh tokens and drops unused codes
9. Deleting a user (admin or an approved privacy request) removes that user's codes, refresh tokens and consents through `lib/oauth/userRecords.mjs`

## Security-Relevant Behavior

### Database connection cache
- `lib/db.mjs` creates one `MongoClient` per function instance, lazily on the first `getDb()` call, and shares the connect promise between concurrent callers (`globalThis.__ssoMongo`).
- A failed connect is never memoised: the rejection clears the cache, closes the failed client and records the failure time. The next `getDb()` at least 1 s later makes a fresh attempt; a call inside that second throws `DbUnavailableError` (`code: 'db_unavailable'`, `retryAfterMs`) instead of starting another connect. After the database recovers, the instance serves normally without a redeploy.
- Log events carry the host only, never the URI's user info: `sso_db_connected` {host, ms}, `sso_db_connect_failed` {host, errorName, ms}, `sso_db_unavailable_fastfail` {retryAfterMs} (sampled 1 in 20).
- `pingDb({ timeoutMs })` returns `{ ok, latencyMs, error? }` within the timeout and never throws; it is the building block for a later health endpoint.


### Social callback state validation
- Google and Facebook login flows use a shared encoded callback state contract
- Callback processing validates state parsing and CSRF binding before continuing login
- Login initiation endpoints are simple `GET` handlers that should return a provider `302` immediately; if they time out in production, treat that as a broader API runtime failure before assuming a provider credential problem

### Account status (disabled users)
- One rule, in `lib/userStatus.mjs`: a public user is blocked exactly when `status === 'disabled'`. Users without a `status` field, and any other value, are not blocked (some creation paths never set `status`).
- It is enforced at three choke points that every sign-in path passes through:
  1. session creation: `createPublicSession` loads the user and throws `AccountDisabledError` (password, PIN, magic link, Google, Facebook, register and admin OAuth completion). JSON routes answer `403 {"error":"account_disabled"}`; redirect routes send the user to `/login?error=account_disabled` (keeping `oauth_request`). Password login answers 403 only after the password matched, so the status is not revealed without the password.
  2. session read: `getPublicSessionFromRequest` treats a disabled user's session as no session, so `/api/oauth/authorize`, consent, admin checks and the account APIs see a signed-out user.
  3. the token endpoint: both the `authorization_code` and the `refresh_token` grant answer `400 invalid_grant` ("The authorization grant is no longer valid") for a missing or disabled user.
- `PATCH /api/admin/public-users/{id}` with `{status:"disabled"}` writes the status, then ends the user's sessions (field-scoped `$set` of `expiresAt`, `revokedAt`, `revokeReason`) and refresh tokens, and answers the two counts. An admin cannot disable their own account (`400 cannot_disable_self`). Re-enabling restores nothing; the user signs in again. Access tokens already issued stay valid until they expire (1 h).
- Logs: `sso_session_refused_disabled` {userId}, `sso_grant_refused_user_state` {userId, clientId, grantType, reason}, `sso_user_disabled` {adminId, userId, revokedSessions, revokedRefreshTokens}; the disable is also written to the audit log as `user.disabled`.

### Logging rule: no tokens
- No session token, cookie value or `Set-Cookie` header is ever logged. `setPublicSessionCookie` logs `sso_session_cookie_set` only.
- As a safety net, every logger format first runs `redactSecrets` (`lib/logger.mjs`): any 64-character hex value and any `public-session=` / `admin-session=` value, in the message or any nested field, becomes `[redacted]`. Shorter prefixes (the 16-character refresh-token hash prefix, 8-character code prefixes) stay readable. The redaction works on copies and never changes the caller's objects.
- Until 5.44.4 the cookie log line carried the whole token (from 2025-10-05). `scripts/revoke-sessions-before.mjs` ends, once and with the owner's approval, every session created before the fix deployment.

### Operations tooling: guarded writes
- Maintenance scripts that write to MongoDB use `scripts/lib/writeGuard.mjs`: dry run by default; `--apply` needs the typed database name; an EJSON backup (mode 600) is written before the first write; only field-scoped `$set` / `$unset` and `insertOne` exist; every touched document is re-read and verified; `restoreFromBackup` (`scripts/restore-write-backup.mjs`) undoes a run field by field where the value is still the one written. Runs are logged as `sso_write_guard_applied` / `sso_write_guard_refused` to the console and `_backups/sso-write-guard.log`.
- Scope: every script under `scripts/` and `scripts/migrations/` that writes, directly or through a `lib/` writer (`registerClient`, `createMagicToken`, the `lib/users.mjs` writers, ...). Scripts that write directly plan their changes through the guard and get the backup and verify; scripts that write through a `lib/` writer get the target display, the typed confirmation and the dry run (they print what they would do and call the writer only with `--apply`). Index creation (`ensureIndex` in `scripts/lib/scriptCli.mjs`) runs only with `--apply`; it is additive and needs no backup.
- No deletes: `deleteMany`, collection drops and `replaceOne` are banned in `scripts/`. The duplicate-account merges (`merge-duplicate-users.mjs`, `merge-duplicate-accounts.mjs`) disable duplicates with `{ status: 'disabled', mergedInto, mergedAt }` instead of deleting them; a disabled account cannot sign in.
- No credentials or identities in code: e-mail addresses and client ids are arguments; new client secrets are written to owner-only `.<name>-client-secret.local` files (covered by `.gitignore`), never printed.
- Enforcement: `npm run guard:repo` (`scripts/check-repo-guardrails.mjs`, rules in `scripts/lib/scriptSafetyRules.mjs`, tests in `__tests__/repo-guardrails-scripts.test.mjs`) fails when a script writes without importing the guard, uses a banned operation, or contains a password literal. The `lib/` writer list in the rules module is explicit; a new `lib/` function that writes must be added to it.
- Production: running a guarded script with `--apply` against production needs the owner's yes on the dry-run counts first (`CLAUDE.md` Section 5).

### Redirect policy
- One module, `lib/redirectPolicy.mjs`, decides every post-login, post-register, post-logout, magic-link and OIDC-logout redirect. The login, register and logout pages ask `POST /api/public/redirect-check` (`lib/clientRedirect.js`); the magic-link routes call it through `lib/redirects.mjs`; `/api/oauth/logout` uses `evaluateLogoutRedirect`. The pages no longer have their own checks.
- Syntax rules, always enforced: `https:` only (plus `http:` to localhost / 127.0.0.1 outside production), no backslash, no control character (also after one percent-decoding), no user info, at most 2,048 characters. They close the DOM XSS through `javascript://localhost/%0a…` and the `/\evil.com` open redirect.
- Origin allowlist: the sso origin plus the origins of the `redirect_uris` and `post_logout_redirect_uris` of active clients, read from `oauthClients` and cached 60 s per instance. `SSO_REDIRECT_POLICY=log` (default): an unregistered origin is followed only when the surface's previous rule allowed it, and logged as `sso_redirect_would_block` {origin, surface}; otherwise refused. `enforce`: refused. A database error refuses (`sso_redirect_policy_error`).
- OIDC logout: exact match against the named active client's `post_logout_redirect_uris` (new optional client field, HTTPS in production); missing or unknown client, or any mismatch, goes to `/`; the error path never follows the parameter. In log mode a target on one of that client's registered origins (or, without a known client, any active client's) is still followed and logged.
- A refused page redirect lands on `/account` (or `/` after logout) with `?redirect_notice=1` and a GDS notice (`role="status"`, focused).
- Logs carry origins only, never paths, query strings, tokens or e-mails: `sso_redirect_blocked`, `sso_redirect_would_block`, `sso_redirect_policy_error`.
- Content-Security-Policy: `middleware.js` creates a 128-bit nonce per request and passes it to `pages/_document.js` (`x-nonce`), which puts it on every Next.js and Mantine script. In log mode the existing policy stays enforced and the nonce policy (no `'unsafe-inline'` for scripts, `'strict-dynamic'`) is sent as `Content-Security-Policy-Report-Only` with reports to `POST /api/csp-report` (`sso_csp_report` {directive, blocked_origin}, body capped at 8 KB). In enforce mode the nonce policy is enforced. `SSO_CSP_POLICY` (`log` or `enforce`) sets this mode on its own; without it the CSP follows `SSO_REDIRECT_POLICY`. Every page is rendered per request (`App.getInitialProps` in `pages/_app.js`), because a page built at build time has no request and so no nonce; do not add `getStaticProps` to a page.

### Consent from a stored request
- `/api/oauth/authorize` stores the validated request (`lib/oauth/authorizationRequests.mjs`): `{id, user_id, client_id, redirect_uri, scope, state, nonce, code_challenge, code_challenge_method, created_at, expires_at, consumed_at, decision}`. `id` is 32 random bytes in base64url; the record is bound to the signed-in user (`user.id`, admin or public), lives 10 minutes and holds no e-mail. `redirect_uri` is the exact-matched (and, for `preserve_initiating_origin` clients, re-pointed) value; `scope` is the final scope. The browser gets only `/oauth/consent?request_id=<id>`.
- The consent page (`pages/oauth/consent.js`, GDS `AuthShell` + `StateBlock`) reads `GET /api/oauth/authorization-requests/{id}` (`200` view: client name, https-only logo and homepage from `oauthClients`, scopes with categories, the user's name, expiry, a same-origin switch-account restart path; `401 login_required`, `403 wrong_user`, `404 request_not_found` for unknown, expired or no-longer-active client, `409 request_used`) and posts only `{decision}` to `POST /api/oauth/authorization-requests/{id}/decision` (`validateRequestOrigin`; `400 invalid_request` for another decision; same `401/403/404/409`). Neither endpoint sends CORS headers.
- The decision consumes the record atomically (`findOneAndUpdate` on `consumed_at: null`, user and expiry in the filter), so one decision wins and the other gets `409`; a miss is explained by a follow-up read. Deny returns the stored `redirect_uri` with `error=access_denied&state`. Approve re-runs `validateAuthorizationRequest` (`400 invalid_scope` / `invalid_client` / `unauthorized_client`) and `checkInternalClientAccess` (denied: the registered URI with `error=access_denied`), stores the consent with the validated client id and final scope (`lib/oauth/consents.mjs`), and mints the code with the stored `nonce` and PKCE values. **Nonce guarantee:** the ID token from a code minted after consent carries the original `nonce`, the same as for a returning user.
- Second check: the stored `redirect_uri` goes through `evaluateRedirect` before any URL is returned (and before anything is written on approve); a refusal answers `400 invalid_request` and logs `sso_consent_redirect_refused`. The page navigates only to the `redirect_url` the server returned.
- Old `?request=<blob>` links: the page's `getServerSideProps` (`lib/oauth/consentPage.mjs`) decodes the blob on the server, copies only `response_type, client_id, redirect_uri, scope, state, nonce, code_challenge, code_challenge_method` and answers `302 /api/oauth/authorize?…`, which validates everything again; over 8 KB or malformed answers a `400` "This link is not valid" page. Nothing from the blob is rendered. The login page's own `oauth_request` blob is unchanged; it re-enters authorize.
- `POST /api/oauth/consent` (kept for cached pages) stores `approved:true` only for an active client and scopes that client may request (`400 invalid_client` / `invalid_scope`, `sso_consent_write_rejected`). `POST /api/oauth/authorize/approve` stays one more release for cached pages; it re-validates and passes `nonce`.
- Logs (never e-mail, code, state or nonce values): `sso_authz_request_stored` {client_id, scope_count, has_nonce}, `sso_consent_decision` {client_id, decision, outcome: ok|invalid|expired|used|wrong_user}, `sso_consent_legacy_restart` {client_id_present}, `sso_consent_redirect_refused` {client_id, reason}, `sso_consent_write_rejected` {reason}.

### Public session cookies
- One writer and reader for both session cookies: `lib/sessionCookies.mjs`
- Over HTTPS: `__Host-` + the cookie name, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`: the cookie belongs to this host only. Other apps sign in through OAuth and keep their own session
- Development without HTTPS: the plain cookie name, `HttpOnly`, `SameSite=Lax`
- Cookies of releases up to 5.54.0 (plain name, with `Domain`) are still accepted and exchanged for the new one on the first request (`sso_session_cookie_migrated`); every sign-in and sign-out deletes them. `SSO_COOKIE_DOMAIN` is read only for that. All old sessions have ended 30 days after the release; then the old name can be removed

### Access request protection
- `/api/users/[userId]/apps/[clientId]/request-access` requires a real validated bearer token
- The token subject must match `userId`
- The token client must match `clientId`

### Admin session identity resolution
- `getAdminUser()` (`lib/auth.mjs`) resolves the acting admin's identity from the database-verified session record (`sessionValidation.session.userId`), never from the unsigned `userId` field carried in the session cookie payload
- This prevents a request from acting as a different admin by presenting a cookie with a modified identity field

### CSRF protection (state-changing requests)

`lib/middleware/csrf.mjs` implements two independent CSRF mechanisms for two different contexts.

**Origin/Referer allowlist** — the primary mechanism for cookie-authenticated admin and public-session routes:
- `validateRequestOrigin(req)` runs inside `requireAdmin()` and `requireUnifiedAdmin()` (`lib/auth.mjs`), which gate the admin API routes, and is also called directly by cookie-authenticated public-session routes (e.g. `pages/api/public/account.js`, `pages/api/public/change-password.js`, `pages/api/public/logout.js`, `pages/api/public/profile.js`, `pages/api/oauth/consent.js`, `pages/api/oauth/authorization-requests/[id]/decision.js`, `pages/api/resource-passwords/index.js`)
- Safe methods (`GET`, `HEAD`, `OPTIONS`) always pass; other methods must present an `Origin` (or, failing that, `Referer`) header that matches a trusted-origin allowlist, or the request is rejected before session/auth logic runs
- Trusted origins are this service itself (`getBaseUrl()`) and `SSO_CSRF_EXTRA_ORIGINS`. The CORS list is not used for this
- Admin routes and the consent routes refuse a request that names no origin. On the other routes it is accepted and logged (`csrf_origin_missing`) until `SSO_CSRF_POLICY=enforce`
- Sign-out (`/api/public/logout`) and `/api/resource-passwords` also accept an app of `SSO_ALLOWED_ORIGINS`, logged as `csrf_cors_origin_accepted`, until `SSO_CSRF_POLICY=enforce`
- Rejections return `403` with a `FORBIDDEN` error code and are recorded via `logSecurityEvent('csrf_origin_rejected', ...)`
- This is a distinct mechanism from CORS (`lib/cors.mjs`): CORS controls whether a browser lets client-side JavaScript read a cross-origin response; this Origin check controls whether the server accepts a state-changing request at all, independent of CORS headers
- Pre-session endpoints (`pages/api/admin/login.js` and equivalents) don't call this check: there is no session cookie yet for a forged cross-site request to ride on, so ambient-cookie CSRF doesn't apply to the login submission itself

**Callback-state CSRF cookie** — used only for the Google/Facebook social-login callback contract:
- `ensureCsrfToken()` sets a signed CSRF cookie when the login flow starts (`pages/api/auth/{google,facebook}/login.js`)
- The encoded OAuth `state` parameter carries a copy of that token; `validateStateCsrfToken()` confirms the callback's `state.csrf` matches the signed cookie before the callback continues (`pages/api/auth/{google,facebook}/callback.js`)
- `clearCsrfCookie()` consumes the cookie after successful validation, so a replayed callback state cannot be validated twice
- This mechanism is unrelated to the Origin/Referer allowlist above; it protects the OAuth callback state parameter specifically, not general state-changing admin/public routes

### Rate limiting
- `express-rate-limit`-based limiters are applied via the shared `applyRateLimiter()` helper (`lib/apiHelpers.mjs`), which resolves once the underlying limiter has finished handling the request — including the case where the limiter itself sends a `429` response instead of calling `next()`
- Distinct limiters exist for public login/register/forgot-password flows, magic-link and PIN endpoints (admin and public), OAuth token/authorize endpoints, and admin login/mutation/query traffic, each with its own window and request cap defined in `lib/middleware/rateLimit.mjs`
- Public login counts wrong answers only: 5 per address and account, 30 per address over all accounts, in 15 minutes
- Callers must check `res.writableEnded` after awaiting the limiter, since a limited request has already sent its own response

### Admin password storage
- Admin passwords are stored as bcrypt hashes (`lib/users.mjs`: `hashAdminPassword()`, `verifyAdminPassword()`)
- Legacy non-bcrypt stored values are compared using a constant-time comparison (`lib/timingSafeCompare.mjs`) and transparently rehashed to bcrypt on the next successful login (lazy migration); no bulk migration or downtime is required

### Machine-only scopes
- `manage_permissions` is defined with `machineOnly: true` (`lib/oauth/scopes.mjs`)
- `validateScopes()` gates only the interactive `/authorize` flow and rejects machine-only scopes there; the `client_credentials` path validates against `client.allowed_scopes` instead
- The distinction is load-bearing: a bearer of `manage_permissions` can write permission records for every user of that client, so it must never be reachable by a token one end user consented to

### Cross-product erasure case ledger
- SSO owns the durable `privacyErasureCases` ledger and its response deadline; each product remains responsible for deleting its own records and sends a scoped receipt to SSO.
- Case identity references are AES-256-GCM encrypted at rest. Ordinary list/detail DTOs remove the encrypted value, idempotency fingerprints, and target-operation hashes.
- `sso:privacy.read`, `sso:privacy.write`, and `sso:privacy.resolve` are machine-only OAuth scopes for tokens with audience `sso` and no user subject. Target receipt writes additionally compare the bearer client id with `SSO_PRIVACY_TARGET_CLIENTS`; identity resolution requires the single `SSO_PRIVACY_RESOLVER_CLIENT_ID`.
- Identity resolution is denied until an administrator verifies the subject and approves the case. Decision routes require a fresh, request-bound unified-admin session. Reads and writes send `Cache-Control: private, no-store`.
- The one configured resolver client receives subject proof v1 only for an approved case. Facebook provider IDs are translated to one exact SSO account inside SSO; the product receives the stable account ID and only an explicitly verified primary email. Missing or duplicate mappings fail closed and profile/provider IDs do not leave SSO.
- Five targets are mandatory (`sso`, `camera`, `fanmass`, `messmass`, `camera_backup`). The scheduled SSO coordinator resolves exact Camera references after approval and advances one photo at a time, calling Camera and Messmass and queueing the Fanmass work, which Fanmass fetches itself (it has no public address). It writes only sanitized receipts after verified product responses and deletes the matched SSO account records after photo targets finish. Ambiguity, provider review, and exhausted retries pause the case for an auditable administrator action. After the backup lifetime (`SSO_PRIVACY_BACKUP_RETENTION_DAYS`) it asks Camera whether a hand-made backup copy still holds a photo, writes the `camera_backup` receipt and closes the case.
- Camera backup is a separate evidence-gated target. A `deleted` receipt requires a complete provider inventory, zero remaining objects, inventory and deletion receipt SHA-256 digests, and a verification timestamp; `not_found` cannot satisfy it. The current backup inventory/restore work is still blocked on Camera #509, so the coordinator leaves the target pending and full completion certificates unavailable.
- Runtime API details, the state machine, key rotation, coordinator retries/leases, deadlines, certificate behavior, and backup limitations are specified in [PRIVACY_ERASURE_CASE_LEDGER.md](PRIVACY_ERASURE_CASE_LEDGER.md). Automatic operation requires the documented integration secrets, case encryption keys, OAuth client registration, and Vercel `CRON_SECRET` to be configured in the deployment.
- Meta's `/api/privacy/meta-data-deletion` route verifies the signed provider request and durably creates/retrieves an SSO erasure case before returning the callback status URL/code. It does not call downstream products; the public status route exposes only sanitized case and target states. Callback protocol and key rotation details are in [PRIVACY_ERASURE_CASE_LEDGER.md](PRIVACY_ERASURE_CASE_LEDGER.md#meta-data-deletion-callback). Production setup still requires Meta App Dashboard configuration and a live callback smoke check.

### Permission reads and writes
- Self-service reads are constrained to the token subject and token client
- App-to-app permission mutations require a client token with `manage_permissions`
- A client lists its own users (`GET /api/apps/{clientId}/users`, `lib/appUsers.mjs`: live consents ∪ permission records, joined with the account) with the same machine token and scope; no other client, user token or session may read it
- Admin-session mutation paths remain available for the admin UI
- Sensitive unified-admin mutations can return `REAUTH_REQUIRED` even when the session is otherwise valid
- Permission DTOs normalize legacy values but the canonical runtime contract is still `none|user|admin` plus `pending|approved|revoked`

## Important Collections

### `users`
- Admin identity store
- Backward compatibility remains for older records, but runtime treats all valid admins as `admin`

### `publicUsers`
- Public user account store
- Can contain password-backed and social-linked identities

### `publicSessions`
- Expired sessions are deleted by the minute job (`deleteExpiredSessions` in `lib/publicSessions.mjs`)
- Public session records
- Contains hashed token, userId, expiry, and request metadata

### `oauthClients`
- OAuth client registrations
- Holds client metadata, allowed scopes, grant settings, and redirect URIs

### `organizations`
- Enterprise tenant records used to scope federation groundwork

### `orgUsers`
- Organization-scoped identities for tenant-managed access

### `enterpriseConnections`
- Enterprise OIDC / SAML metadata inventory and future SCIM attachment point

### `appPermissions`
- Central per-user, per-app authorization records
- Canonical source of app access state

### `auditLogs`
- Admin action audit trail

### `appAccessLogs`
- Access attempts and permission-change events around app authorization
- Access attempts are deleted after 90 days by the minute job (`deleteOldSignInLogs` in `lib/appAccessLogs.mjs`); permission changes stay

### `accessTokens`
- OAuth bearer access token records issued at `/api/oauth/token` (`lib/oauth/tokens.mjs`)

### `refreshTokens`
- OAuth refresh token records (`lib/oauth/tokens.mjs`), stored as a hash. `family_id` is the same for every token that came from one sign-in, `parent_token` is the token it replaced
- A refresh exchanges the token in one atomic step and always returns a new one. The exchanged token is still accepted for 30 seconds, so parallel requests and a lost answer do not sign the user out; a later second use ends the family (`reuse_detected`, log event `oauth_refresh_token_reuse`)
- Ending a token ends its family and the access tokens that came with it

### `revokedAccessTokens`
- `jti` of access tokens ended through `POST /api/oauth/revoke` (`lib/oauth/tokens.mjs`): `{jti:1}` unique, deleted by a TTL index on `expires_at` when the token would have expired. When the database cannot answer, an access token is not accepted

### `authorizationCodes`
- Short-lived OAuth authorization codes pending exchange at `/api/oauth/token` (`lib/oauth/codes.mjs`)

### `userConsents`
- Per-user, per-client OAuth consent grants, written only with a validated client id and scope (`lib/oauth/consents.mjs`, from the consent decision and `POST /api/oauth/consent`); read by `pages/api/oauth/authorize.js`

### `authorizationRequests`
- Server-stored authorization requests waiting for the user's consent decision (`lib/oauth/authorizationRequests.mjs`): user-bound, single use, `expires_at` a BSON Date with a TTL index (`expireAfterSeconds: 0`), `{id:1}` unique; no e-mail

### `adminSessions`
- Expired sessions are deleted by the minute job (`deleteExpiredSessions` in `lib/publicSessions.mjs`)
- Legacy admin session records (see Canonical Runtime Model, "Legacy session storage") (`lib/sessions.mjs`)

### `publicMagicTokens`
- E-mailed links for users (`lib/magic.mjs`): `typ` is `public-magic` (sign-in), `email_verification` or `social_link`, whose provider profile is in `data`. `{jti:1}` unique; deleted when `exp` has passed

### `adminMagicTokens`
- Signed, single-use magic-link tokens for admin access (`lib/magic.mjs`)

### `loginPins`
- PIN-verification codes issued on selected login attempts, admin and public, stored as a keyed hash (`lib/loginPin.mjs`)

### `systemSettings`
- Runtime-configurable settings, including the PIN-verification trigger frequency (`lib/loginPin.mjs`)

### `resourcePasswords`
- Shared resource-level passwords and usage tracking, generic across resources (`lib/resourcePasswords.mjs`)

### `passwordResetTokens`
- Time-limited, single-use password reset tokens for all user types (`lib/passwordReset.mjs`)

### `orgEmailConfigs`
- Per-organization email provider configuration (SMTP, Resend) for multi-tenant sending (`lib/orgEmailConfig.mjs`)

## Known Boundaries

- Next.js Pages Router requires consistent dynamic segment names within the same path family. For example, `/api/admin/orgs/[orgId]` and `/api/admin/orgs/[orgId]/users/[id]` are valid together, but mixing `/api/admin/orgs/[id]` with nested `/api/admin/orgs/[orgId]/...` can break the production runtime even if the build passes.
- Passkeys are not implemented yet
- Apple Sign In is not implemented yet
- Enterprise federation features such as SAML and SCIM are not implemented yet
- Enterprise groundwork endpoints exist, but they currently stop at metadata/configuration inventory rather than live federation runtime
- Documentation pages under `pages/docs` may still lag behind this file and should be treated as secondary until reconciled
- The current repo still contains legacy local styling infrastructure that has not yet been replaced by the shared Mantine-first design-system target
