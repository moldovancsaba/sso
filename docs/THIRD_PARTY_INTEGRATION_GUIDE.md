# Third-Party Integration Guide — SSO Service

**Version**: 5.56.0

For SovereignCode Desktop select **Public native or browser client**, **Authorization Code**, and scopes `openid profile`. Register `https://sso.doneisbetter.com/sovereigncode-callback.html`. This callback forwards the one-time authorization response to the fixed listener on the initiating Mac. The app exchanges its code using S256 PKCE and its public client ID.


**Last Updated**: 2026-10-23T15:36:00.000Z
**Service URL**: https://sso.doneisbetter.com  
**Status**: Current Runtime Guide

## Overview

The SSO service provides:

- OAuth 2.0 / OIDC login and token issuance
- centralized app-approval and role management
- hosted public-user authentication

## Design / UI / UX SSOT

If you are building or modifying hosted UI surfaces, admin screens, auth forms, or shared component patterns around this service, use the shared design-system source of truth:

- [general-design-system README](https://github.com/sovereignsquad/general-design-system/blob/main/README.md)

That directory is authoritative for Mantine-first component, form, modal, and interaction rules across projects.

## What You Get

- Single Sign-On across integrated applications
- Public authentication methods: password, magic link, PIN, Google, Facebook
- Standard OAuth 2.0 / OIDC flows with PKCE support
- Canonical per-app roles: `none`, `user`, `admin`
- Canonical per-app statuses: `pending`, `approved`, `revoked`
- Centralized approval workflows managed in SSO

Planned but not currently implemented:

- Apple Sign In
- passkeys
- enterprise federation such as SAML and SCIM

## Integration Methods

| Method | Best For | Domain Requirement | Notes |
| --- | --- | --- | --- |
| OAuth2 / OIDC | External domains, mobile apps, SPAs, server apps | Any domain | Recommended default |
| Social Login via hosted SSO | Lower-friction end-user auth | Any domain | End users authenticate on the hosted SSO login page |
| Client Credentials (M2M) | Agents, daemons, scheduled jobs, service-to-service | Any domain | No user context; no browser; see Method 4 |

## Method 1: OAuth2 / OIDC

### Recommended flow

Use Authorization Code flow, with PKCE for public clients.

1. Register an OAuth client in the SSO admin UI.
2. Redirect users to `/api/oauth/authorize`.
3. Receive an authorization code on your redirect URI.
4. Exchange the code at `/api/oauth/token`.
5. Validate the returned `id_token` and use the `access_token` for SSO API calls.

### Authorization request

```http
GET https://sso.doneisbetter.com/api/oauth/authorize
  ?client_id=YOUR_CLIENT_ID
  &redirect_uri=https://yourapp.com/auth/callback
  &response_type=code
  &scope=openid%20profile%20email%20offline_access
  &state=RANDOM_STATE
  &nonce=RANDOM_NONCE
  &code_challenge=PKCE_CODE_CHALLENGE
  &code_challenge_method=S256
```

Supported optional parameters include:

- `prompt`
- `provider`
- `login_hint`

### Consent and `nonce`

When the user has not yet granted your app the requested scopes (or you send `prompt=consent`),
sso stores the validated request on its own server for 10 minutes, bound to the signed-in user,
and shows its consent screen at `/oauth/consent?request_id=…`. The screen shows your app's name
and logo from your client record (the logo only if it is an `https://` URL); nothing it shows
comes from the link.

- **Allow:** the user returns to your registered `redirect_uri` with `code` and `state`.
- **Deny:** the user returns to your registered `redirect_uri` with `error=access_denied` and
  `state`. sso never sends the user to a URI that is not registered on your client.
- **`nonce`:** the `nonce` you sent to `/api/oauth/authorize` is now always in the ID token,
  including the first login right after consent (earlier versions dropped it on that one login,
  so clients that check `nonce` saw "login failed once, then worked"). Keep checking it.
- A consent request can be answered once and expires after 10 minutes; an expired one asks the
  user to go back to your app and sign in again, so start a fresh authorization request.

### Token exchange

```http
POST https://sso.doneisbetter.com/api/oauth/token
Content-Type: application/json

{
  "grant_type": "authorization_code",
  "code": "AUTHORIZATION_CODE",
  "client_id": "YOUR_CLIENT_ID",
  "client_secret": "YOUR_CLIENT_SECRET",
  "redirect_uri": "https://yourapp.com/auth/callback",
  "code_verifier": "PKCE_CODE_VERIFIER"
}
```

Success response:

```json
{
  "access_token": "JWT_ACCESS_TOKEN",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "REFRESH_TOKEN",
  "id_token": "JWT_ID_TOKEN"
}
```

### OIDC endpoints

- `GET /.well-known/openid-configuration`
- `GET /.well-known/jwks.json`
- `GET /api/oauth/userinfo`
- `POST /api/oauth/revoke`
- `GET /api/oauth/logout`

### Token usage

- Use the `id_token` for identity claims.
- Use the `access_token` for SSO API calls.
- Refresh expired access tokens with `grant_type=refresh_token`. Every answer carries a new `refresh_token`: store it and use it next time. The old one is accepted for 30 more seconds, for requests that run at the same time; using it later ends the whole sign-in and the user has to sign in again.
- `POST /api/oauth/revoke` ends an access or refresh token of your own client. Send `token` and `client_id`, and `client_secret` unless the client is public. `503 temporarily_unavailable` means: try again.
- `POST /api/oauth/introspect` tells a client with a secret about tokens issued to it or meant for it. Any other token is `{"active": false}`.
- Do not infer per-app access or per-app admin role from the ID token alone. Use the permission APIs when app authorization matters.

## App-Level Permissions

SSO owns per-app access decisions. The canonical model is:

- role: `none`, `user`, `admin`
- status: `pending`, `approved`, `revoked`

Access is granted only when:

- `status === "approved"`
- `role !== "none"`

### User/client permission read

```http
GET /api/users/{userId}/apps/{clientId}/permissions
Authorization: Bearer ACCESS_TOKEN
```

Valid callers:

- the same user for the same client
- the same client with `manage_permissions`
- an authenticated admin session

### Client user listing

```http
GET /api/apps/{clientId}/users?search=&page=1&limit=50
Authorization: Bearer MACHINE_ACCESS_TOKEN
```

Every SSO account related to the client — a live consent (the consent screen) or a
permission record (an access request or an admin grant) — joined with the account's email,
name, status and last sign-in. This is how an application's own rights management shows a
user *before* that user's first sign-in to it: the application learns about a user only on
sign-in, SSO knows the whole list.

Requirements:

- bearer token must belong to the same client (`client_credentials` grant)
- bearer token must include `manage_permissions`

`search` matches email or name as a literal, case-insensitive substring; `limit` is at most
200. The response is `{ clientId, users, total, page, pages, limit }`, each user
`{ id, email, name, status, emailVerified, picture, createdAt, lastLoginAt, consent, permission }`
where `consent` is `{ scope, grantedAt }` or `null` and `permission` is the canonical
permission DTO fields (`role`, `status`, `hasAccess`, `requestedAt`, `grantedAt`,
`lastAccessedAt`) or `null`. Accounts that no longer exist are omitted; a revoked consent no
longer relates the user to the client. No password hash or provider payload is ever included.

### App-managed permission write

```http
PUT /api/users/{userId}/apps/{clientId}/permissions
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{
  "role": "user",
  "status": "approved"
}
```

Requirements:

- bearer token must belong to the same client
- bearer token must include `manage_permissions`

### Admin-managed permission write

```http
PUT /api/admin/users/{userId}/apps/{clientId}/permissions
Cookie: admin-session=... or public-session=...
Content-Type: application/json

{
  "role": "admin",
  "status": "approved"
}
```

The canonical admin UI path now uses `GET /api/admin/session`, which can validate either a legacy admin session or the current OAuth-backed admin public session.

### Access-request flow

If a user does not yet have app access, the client can create a pending request:

```http
POST /api/users/{userId}/apps/{clientId}/request-access
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{
  "email": "user@example.com",
  "name": "User Name"
}
```

Security requirements:

- token must be a user-bound access token
- token subject must match `userId`
- token client must match `clientId`

## Method 2: Session Endpoints (SSO pages only)

These endpoints serve the SSO pages themselves. The session cookie is sent to the SSO host only, so an app on another host cannot use them; use OAuth (Method 1) and `GET /api/oauth/userinfo` instead.

### Public session validation

```http
GET /api/public/session
Cookie: public-session=...
```

Success response:

```json
{
  "isValid": true,
  "user": {
    "id": "user-uuid",
    "email": "user@example.com",
    "name": "User Name",
    "role": "user",
    "status": "active",
    "emailVerified": true,
    "loginMethods": ["password", "google"]
  }
}
```

### Compatibility validation helper

```http
GET /api/sso/validate
Cookie: public-session=... or admin-session=...
```

Kept for the SSO's own pages.

### Admin session validation

```http
GET /api/admin/session
Cookie: public-session=... or admin-session=...
```

Use this for the hosted admin UI contract. Unified-admin responses can also include:

```json
{
  "auth": {
    "model": "unified-public-session",
    "authenticatedAt": "2026-05-21T10:00:00.000Z",
    "requiresRecentAuth": false
  }
}
```

## Method 3: Hosted Public Authentication

### Public registration

```http
POST /api/public/register
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "StrongPassword123",
  "name": "User Name"
}
```

This endpoint:

- answers `202 {"status":"check_email"}` for every address and sets no cookie
- sends a new user a link that confirms the address and signs them in
- never changes an existing account; its owner gets an e-mail that says the account exists

### Public password login

```http
POST /api/public/login
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "StrongPassword123"
}
```

Important:

- this endpoint sets a `public-session` cookie
- every sign-in that does not work answers `401 {"error":"invalid_credentials"}`, whatever the cause
- a new account whose address is not confirmed yet answers `403 {"error":"email_not_verified"}`; `POST /api/public/resend-verification` with `email` sends the link again
- it does not return OAuth tokens directly
- some logins ask for a code sent by e-mail: the answer is `200 {"success":false,"requiresPin":true}` and no session exists until `verify-pin` succeeds
- only wrong passwords count towards the limit; `429` carries `message` and `retryAfter` (seconds)

### Magic-link request

```http
POST /api/public/request-magic-link
Content-Type: application/json

{
  "email": "user@example.com",
  "redirect_uri": "https://yourapp.com/after-login"
}
```

This endpoint answers the same for known and unknown addresses. It answers `503 {"error":"email_failed"}` for every address while the mail service is down.

The link opens a page of the SSO service, and its button signs the person in.

### Who is who: `sub` and `email_verified`

- Store the `sub` of the ID token as the key of your user. It never changes.
- `email_verified` can be `false`. It is `true` only when the person proved that the inbox is theirs. Match a person by e-mail address, or show data because of it, only when it is `true`.
- Do not refuse a sign-in because of `false`, unless your app needs a confirmed address; then ask the person to confirm it at `/account` of the SSO service.

### PIN verification

```http
POST /api/public/verify-pin
Content-Type: application/json

{
  "email": "user@example.com",
  "pin": "123456"
}
```

A wrong code answers `401` with `message` and `attemptsLeft`. `POST /api/public/resend-pin` with `email` and `password` sends a new code; the older one stops working.

## Method 4: Machine-to-Machine (agents and background services)

Use this when the caller is **not a person** — an agent, a daemon, a scheduled job, or
one service calling another. The interactive `authorization_code` flow cannot be used
headlessly: it requires a browser and a human to authenticate and consent.

### Registering a machine client

Register a dedicated confidential client per automated caller — not one shared client
reused by several. Revocation and audit are per-client, so a shared client cannot be
withdrawn from one caller without breaking the rest.

- `grant_types` must include `client_credentials`
- omit redirect URIs — this grant never redirects
- keep `allowed_scopes` as narrow as the job requires

### Token request

```http
POST https://sso.doneisbetter.com/api/oauth/token
Content-Type: application/json

{
  "grant_type": "client_credentials",
  "client_id": "YOUR_CLIENT_ID",
  "client_secret": "YOUR_CLIENT_SECRET",
  "scope": "manage_permissions"
}
```

Success response:

```json
{
  "access_token": "JWT_ACCESS_TOKEN",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "manage_permissions"
}
```

Send credentials in the **request body**, or for this grant only as an HTTP Basic
`Authorization` header (client ID as the user name, client secret as the password). Use one
method per request; sending both returns `invalid_request`. The `authorization_code` and
`refresh_token` grants read the request body only, so OIDC discovery advertises
`client_secret_post` alone and a library that reads the discovery document picks correctly.

### What a machine token is and is not

- It carries **no `sub` claim** and no user identity. `client_id` identifies the caller.
- No refresh token is issued. Request a new token when the current one expires; they
  last one hour by default (`OAUTH2_ACCESS_TOKEN_LIFETIME`).
- No `id_token` is issued — there is no user to describe.
- It cannot pass a user-identity check. Endpoints that compare the token's subject
  against a `userId` will correctly refuse it.

### Scopes

`scope` is **required** on this grant. Omitting it returns `invalid_scope`. It previously
defaulted to `manage_permissions`, so a caller that forgot the parameter was handed the
strongest machine scope it was allowed to hold; that default is gone.

Two kinds of machine scope exist.

**Resource scopes**, named `<resource>:<capability>`, authorize calls against one backend
service and nothing else. Request the narrowest one that does the job:

| Scope | Grants |
| --- | --- |
| `classscout:ingest.write` | Create and patch provider records via the ClassScout ingest API |
| `classscout:catalog.read` | Read the ClassScout provider catalog |
| `classscout:content.edit` | Maintain live listings, editorial pieces and settings through the ClassScout admin API, with no human login |
| `management:ingest.write` | Create and patch listing records via the management ingest API |
| `management:catalog.read` | Read the management listing catalog |
| `management:content.edit` | Maintain live listings and editorial pieces through the management admin API, with no human login |
| `management:staff` | Act as staff in the management app — console and admin actions — with no human login |

`management:staff` is the most privileged of these. It exists for headless staff-console
work, and it is deliberately separate from the two `management:` ingest/catalog scopes: a
caller that writes listings should not thereby be able to act as staff, and vice versa.
Request it only for a caller that genuinely performs staff actions.

**`manage_permissions`** writes per-user app-permission records *at SSO itself*. It is not a
general-purpose machine scope — do not request it unless your caller administers SSO
permissions. Most integrations want a resource scope instead.

All of the above are **machine-only**: obtainable through this grant and rejected on
`/api/oauth/authorize`. A token obtained by one end user must never carry a scope that acts
on every user's data, or on a whole backend service.

Requesting a scope outside the client's `allowed_scopes` returns `invalid_scope`.

### Audience — which service a token is for

A token's `aud` claim names the **resource the token is for**, derived from the resource
prefix of the scopes you requested. `client_id` still identifies you, the caller.

```json
{ "aud": "classscout", "client_id": "openclaw-worker", "scope": "classscout:ingest.write" }
```

This is what lets a resource server reject a token minted for a different service
(RFC 9068 §4). Validate it: a service that accepts any well-signed SSO token regardless of
`aud` accepts tokens issued for every other service too.

Scopes that name no resource — `manage_permissions`, and user scopes such as `read:cards` —
leave `aud` set to the requesting `client_id`, exactly as before.

**One token per resource.** A request whose scopes span two resources is refused with
`invalid_scope`. A single bearer string valid at two services means leaking one leaks both;
ask for a ClassScout token and a management token separately.

You may also send RFC 8707 `resource` alongside `scope`. It is accepted only as an
assertion — it must equal the resource your scopes already name, or the request is refused
with `invalid_target`. It cannot aim a token at a service you hold no scope for.

### Revoking an agent

Set the client's `status` to `suspended`. The token endpoint refuses to issue new tokens
for a non-`active` client. Already-issued access tokens remain valid until they expire,
so treat one hour as the worst-case revocation lag.

## Social Login

Current hosted social providers:

- Google
- Facebook

Endpoints:

- `GET /api/auth/google/login`
- `GET /api/auth/google/callback`
- `GET /api/auth/facebook/login`
- `GET /api/auth/facebook/callback`

The hosted social-login flow:

- uses a canonical encoded callback state contract
- binds callback state to the signed CSRF cookie
- clears the callback CSRF cookie after successful validation
- preserves `oauth_request` when social login is part of an OAuth flow

## Register Every Return URL

Since 5.44.6 sso decides every redirect in one place (`lib/redirectPolicy.mjs`):

- **Allowed schemes:** `https:` only (plus `http://localhost` outside production). `javascript:`, `data:`, backslashes and control characters are always refused.
- **Allowed destinations:** the sso origin and the origins of the registered `redirect_uris` of active clients. This applies to the `redirect` parameter of `/login`, `/register` and `/logout`, and to magic-link return targets. Register every URL your users return to: sso.doneisbetter.com refuses an unregistered origin, and the user lands on `/account` (or `/` after logout) with a notice. An installation with `SSO_REDIRECT_POLICY` unset or `log` records it as `sso_redirect_would_block` instead.
- **OIDC logout:** `GET /api/oauth/logout?client_id=…&post_logout_redirect_uri=…&state=…` follows `post_logout_redirect_uri` only when it exactly matches one of the client's `post_logout_redirect_uris` (a new client field, HTTPS only in production, set through the admin client API). Always send `client_id`: without it, or with an unknown one, the user lands on `/`. To return the user to a varying page, register one fixed address and carry the page in `state`.

## Security Best Practices

- use Authorization Code flow, not implicit-style patterns
- use PKCE for public clients
- always send `state`
- send `nonce` for OIDC login flows
- exchange tokens server-side when a client secret is involved
- treat `id_token` and `access_token` as separate contracts
- never assume app access from authentication alone; check permission state

## Common Integration Mistakes

- requesting non-canonical scopes or custom role scopes
- assuming `/api/public/login` returns bearer tokens
- using stale permission statuses such as `active` instead of `approved`
- treating `none` as a canonical granted status instead of “no granted role / no record”
- attempting to manage another client’s permissions with a bearer token

## Related Docs

- [docs/README.md](README.md)
- [docs/ARCHITECTURE.md](ARCHITECTURE.md)
- [docs/MULTI_APP_PERMISSIONS.md](MULTI_APP_PERMISSIONS.md)
