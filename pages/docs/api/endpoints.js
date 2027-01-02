import { DocsPageShell, GdsProse, PublicShell, Stack } from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../../lib/docs-shell-config'

export default function ApiEndpoints() {
  return (
    <PublicShell {...getDocsShellProps('/docs/api/endpoints')}>
      <DocsPageShell
        eyebrow="API Reference"
        footerNext={{ href: '/docs/api/responses', label: 'Response formats' }}
        lead="Canonical endpoint map for OAuth, public auth, social login, and permission-management APIs."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs/api/endpoints')}
        title="API Endpoints Reference"
      >
      <Stack gap="xl">
        <Stack component="section" gap="stack-gap" id="oauth">
          <GdsProse>
            <h2>OAuth / OIDC</h2>

            <h3>GET /api/oauth/authorize</h3>
            <p>Starts the OAuth authorization-code flow.</p>
          </GdsProse>
          <DocsCodeBlock code={`GET /api/oauth/authorize
  ?client_id=YOUR_CLIENT_ID
  &redirect_uri=https://yourapp.com/auth/callback
  &response_type=code
  &scope=openid%20profile%20email%20offline_access
  &state=RANDOM_STATE
  &nonce=RANDOM_NONCE
  &code_challenge=PKCE_CHALLENGE
  &code_challenge_method=S256`} />
          <GdsProse>
            <p>Optional parameters currently supported include <code>prompt</code>, <code>provider</code>, and <code>login_hint</code>.</p>
            <p>
              When the user has not yet agreed to your app&apos;s scopes, sso keeps the validated request on the
              server for 10 minutes and shows its consent screen. After Allow, the user returns to your registered{' '}
              <code>redirect_uri</code> with <code>code</code> and <code>state</code>; after Deny, with{' '}
              <code>error=access_denied</code> and <code>state</code>. The <code>nonce</code> you sent is in the
              ID token on every login, the first one after consent included.
            </p>

            <h3>POST /api/oauth/token</h3>
            <p>Exchanges an authorization code or refresh token for new tokens.</p>
          </GdsProse>
          <DocsCodeBlock code={`POST /api/oauth/token
Content-Type: application/json

{
  "grant_type": "authorization_code",
  "code": "AUTHORIZATION_CODE",
  "client_id": "YOUR_CLIENT_ID",
  "client_secret": "YOUR_CLIENT_SECRET",
  "redirect_uri": "https://yourapp.com/auth/callback",
  "code_verifier": "PKCE_VERIFIER"
}`} />

          <GdsProse>
            <h3>GET /api/oauth/userinfo</h3>
            <p>Returns OIDC claims for the current access token.</p>

            <h3>POST /api/oauth/revoke</h3>
            <p>Revokes an access or refresh token of the requesting client. A public client sends no client_secret.</p>

            <h3>GET /.well-known/openid-configuration</h3>
            <p>Returns discovery metadata for OIDC clients.</p>

            <h3>GET /.well-known/jwks.json</h3>
            <p>Returns the public signing keys used for JWT verification.</p>
          </GdsProse>
        </Stack>

        <Stack component="section" gap="stack-gap" id="public">
          <GdsProse>
            <h2>Public Authentication</h2>

            <h3>POST /api/public/register</h3>
            <p>Starts a new account. The answer is <code>202</code> with <code>status: check_email</code> for every address, and no session exists yet: the link in the e-mail confirms the address and signs the person in. An existing account is never changed.</p>
          </GdsProse>
          <DocsCodeBlock code={`POST /api/public/register
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "StrongPassword123",
  "name": "User Name"
}`} />

          <GdsProse>
            <h3>POST /api/public/login</h3>
            <p>Authenticates a user with email and password, then sets the session cookie of the SSO service. A new account first has to confirm its address; <code>POST /api/public/resend-verification</code> with <code>email</code> sends the link again.</p>
          </GdsProse>
          <DocsCodeBlock code={`POST /api/public/login
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "StrongPassword123"
}`} />
          <GdsProse>
            <p>This endpoint is cookie-session based. It does not return OAuth tokens.</p>

            <h3>POST /api/public/request-magic-link</h3>
            <p>Requests a passwordless magic link. The link opens a page with a button, and the button signs the person in.</p>
          </GdsProse>
          <DocsCodeBlock code={`POST /api/public/request-magic-link
Content-Type: application/json

{
  "email": "user@example.com",
  "redirect_uri": "https://yourapp.com/after-login"
}`} />
          <GdsProse>
            <p>Response is intentionally generic even when the account does not exist.</p>

            <h3>POST /api/public/verify-pin</h3>
            <p>Completes a PIN-gated login flow. A wrong code answers <code>401</code> with <code>message</code> and <code>attemptsLeft</code>.</p>

            <h3>POST /api/public/resend-pin</h3>
            <p>Sends a new code for a sign-in that waits for one. Needs <code>email</code> and <code>password</code>; the older code stops working.</p>

            <h3>POST /api/public/forgot-password</h3>
            <p>E-mails a one-time link to set a new password. The answer is the same when the account does not exist.</p>

            <h3>POST /api/public/reset-password</h3>
            <p>Sets a new password with the <code>token</code> from the link and <code>newPassword</code>, and ends every session of the user.</p>

            <h3>{'DELETE /api/public/authorizations/{clientId}'}</h3>
            <p>Removes an app the signed-in user allowed.</p>

            <h3>GET /api/public/session</h3>
            <p>Used by the SSO pages themselves: validates their session cookie and returns sanitized user information. Apps use <code>GET /api/oauth/userinfo</code>.</p>

            <h3>GET /api/sso/validate</h3>
            <p>Compatibility endpoint for the SSO pages themselves: admin or public session.</p>
          </GdsProse>
        </Stack>

        <Stack component="section" gap="stack-gap" id="social">
          <GdsProse>
            <h2>Social Login</h2>

            <h3>GET /api/auth/google/login</h3>
            <h3>GET /api/auth/google/callback</h3>
            <h3>GET /api/auth/facebook/login</h3>
            <h3>GET /api/auth/facebook/callback</h3>

            <p>
              Social login uses the same hosted SSO flow, with canonical callback-state parsing,
              CSRF binding, and public-session creation. These callbacks can also resume an OAuth flow
              when the login originated inside <code>/api/oauth/authorize</code>.
            </p>
          </GdsProse>
        </Stack>

        <Stack component="section" gap="stack-gap" id="permissions">
          <GdsProse>
            <h2>Permission APIs</h2>

            <h3>GET /api/users/[userId]/apps/[clientId]/permissions</h3>
            <p>Reads a permission record for a user/client pair.</p>
            <p>Allowed via:</p>
            <ul>
              <li>matching user-bound access token for the same client</li>
              <li>matching client token with <code>manage_permissions</code></li>
              <li>admin session</li>
            </ul>

            <h3>PUT /api/users/[userId]/apps/[clientId]/permissions</h3>
            <p>Client-managed permission upsert. Requires a bearer token for the same client with <code>manage_permissions</code>.</p>
          </GdsProse>
          <DocsCodeBlock code={`PUT /api/users/{userId}/apps/{clientId}/permissions
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{
  "role": "user",
  "status": "approved"
}`} />

          <GdsProse>
            <h3>DELETE /api/users/[userId]/apps/[clientId]/permissions</h3>
            <p>Client-managed revoke for the same client.</p>

            <h3>GET /api/apps/[clientId]/users</h3>
            <p>
              Lists every SSO account related to the client — a live consent or a permission record —
              joined with the account. This is how an application&apos;s own rights management sees a user
              before that user&apos;s first sign-in to it. Requires a <code>client_credentials</code> bearer
              token for the same client with <code>manage_permissions</code>: <code>401</code> without a valid
              token, <code>403</code> without the scope or for another client&apos;s id.
            </p>
          </GdsProse>
          <DocsCodeBlock code={`GET /api/apps/{clientId}/users?search=&page=1&limit=50
Authorization: Bearer MACHINE_ACCESS_TOKEN`} />
          <GdsProse>
            <p>
              <code>search</code> matches email or name as a literal, case-insensitive substring;{' '}
              <code>limit</code> is at most 200. The response is{' '}
              <code>{'{ clientId, users, total, page, pages, limit }'}</code>; each user carries{' '}
              <code>id</code>, <code>email</code>, <code>name</code>, <code>status</code>,{' '}
              <code>emailVerified</code>, <code>picture</code>, <code>createdAt</code>,{' '}
              <code>lastLoginAt</code>, <code>consent</code> (<code>{'{ scope, grantedAt }'}</code> or{' '}
              <code>null</code>) and <code>permission</code> (the canonical permission DTO fields or{' '}
              <code>null</code>). No password hash or provider payload is ever included.
            </p>

            <h3>POST /api/users/[userId]/apps/[clientId]/request-access</h3>
            <p>Creates a pending access request for the same token subject and same token client.</p>
          </GdsProse>
          <DocsCodeBlock code={`POST /api/users/{userId}/apps/{clientId}/request-access
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{
  "email": "user@example.com",
  "name": "User Name"
}`} />

          <GdsProse>
            <h3>PUT /api/admin/users/[userId]/apps/[clientId]/permissions</h3>
            <p>Admin-managed permission update.</p>
          </GdsProse>
          <DocsCodeBlock code={`PUT /api/admin/users/{userId}/apps/{clientId}/permissions
Cookie: admin-session=... or public-session=...
Content-Type: application/json

{
  "role": "admin",
  "status": "approved"
}`} />

          <GdsProse>
            <h3>DELETE /api/admin/users/[userId]/apps/[clientId]/permissions</h3>
            <p>Admin-managed revoke. Returns a canonical revoked/none permission shape.</p>
          </GdsProse>
        </Stack>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  )
}
