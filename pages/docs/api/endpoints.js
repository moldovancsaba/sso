import {
  Stack,
  Title,
  Text,
  Code,
  List,
  Box,
} from '@mantine/core'
import { DocsPageShell, PublicShell } from '@sovereignsquad/gds-core/server'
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
        <Box component="section" id="oauth">
          <Title mb="sm" order={2}>OAuth / OIDC</Title>

          <Title mb="xs" order={3}>GET /api/oauth/authorize</Title>
          <Text size="sm">Starts the OAuth authorization-code flow.</Text>
          <Code block>
            {`GET /api/oauth/authorize
  ?client_id=YOUR_CLIENT_ID
  &redirect_uri=https://yourapp.com/auth/callback
  &response_type=code
  &scope=openid%20profile%20email%20offline_access
  &state=RANDOM_STATE
  &nonce=RANDOM_NONCE
  &code_challenge=PKCE_CHALLENGE
  &code_challenge_method=S256`}
          </Code>
          <Text size="sm">Optional parameters currently supported include <code>prompt</code>, <code>provider</code>, and <code>login_hint</code>.</Text>
          <Text size="sm">
            When the user has not yet agreed to your app&apos;s scopes, sso keeps the validated request on the
            server for 10 minutes and shows its consent screen. After Allow, the user returns to your registered{' '}
            <code>redirect_uri</code> with <code>code</code> and <code>state</code>; after Deny, with{' '}
            <code>error=access_denied</code> and <code>state</code>. The <code>nonce</code> you sent is in the
            ID token on every login, the first one after consent included.
          </Text>

          <Title mb="xs" mt="lg" order={3}>POST /api/oauth/token</Title>
          <Text size="sm">Exchanges an authorization code or refresh token for new tokens.</Text>
          <Code block>
            {`POST /api/oauth/token
Content-Type: application/json

{
  "grant_type": "authorization_code",
  "code": "AUTHORIZATION_CODE",
  "client_id": "YOUR_CLIENT_ID",
  "client_secret": "YOUR_CLIENT_SECRET",
  "redirect_uri": "https://yourapp.com/auth/callback",
  "code_verifier": "PKCE_VERIFIER"
}`}
          </Code>

          <Title mb="xs" mt="lg" order={3}>GET /api/oauth/userinfo</Title>
          <Text size="sm">Returns OIDC claims for the current access token.</Text>

          <Title mb="xs" mt="lg" order={3}>POST /api/oauth/revoke</Title>
          <Text size="sm">Revokes a token owned by the requesting client.</Text>

          <Title mb="xs" mt="lg" order={3}>GET /.well-known/openid-configuration</Title>
          <Text size="sm">Returns discovery metadata for OIDC clients.</Text>

          <Title mb="xs" mt="lg" order={3}>GET /.well-known/jwks.json</Title>
          <Text size="sm">Returns the public signing keys used for JWT verification.</Text>
        </Box>

        <Box component="section" id="public">
          <Title mb="sm" order={2}>Public Authentication</Title>

          <Title mb="xs" order={3}>POST /api/public/register</Title>
          <Text size="sm">Creates a new public user, or adds a password to an existing social-only account with the same email.</Text>
          <Code block>
            {`POST /api/public/register
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "StrongPassword123",
  "name": "User Name"
}`}
          </Code>

          <Title mb="xs" mt="lg" order={3}>POST /api/public/login</Title>
          <Text size="sm">Authenticates a user with email and password, then sets the <code>public-session</code> cookie.</Text>
          <Code block>
            {`POST /api/public/login
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "StrongPassword123"
}`}
          </Code>
          <Text size="sm">This endpoint is cookie-session based. It does not return OAuth tokens.</Text>

          <Title mb="xs" mt="lg" order={3}>POST /api/public/request-magic-link</Title>
          <Text size="sm">Requests a passwordless magic link for a verified public user account.</Text>
          <Code block>
            {`POST /api/public/request-magic-link
Content-Type: application/json

{
  "email": "user@example.com",
  "redirect_uri": "https://yourapp.com/after-login"
}`}
          </Code>
          <Text size="sm">Response is intentionally generic even when the account does not exist.</Text>

          <Title mb="xs" mt="lg" order={3}>POST /api/public/verify-pin</Title>
          <Text size="sm">Completes a PIN-gated login flow.</Text>

          <Title mb="xs" mt="lg" order={3}>GET /api/public/session</Title>
          <Text size="sm">Validates the <code>public-session</code> cookie and returns sanitized user information.</Text>

          <Title mb="xs" mt="lg" order={3}>GET /api/sso/validate</Title>
          <Text size="sm">Compatibility endpoint for mixed admin/public shared-domain session validation.</Text>
        </Box>

        <Box component="section" id="social">
          <Title mb="sm" order={2}>Social Login</Title>

          <Title mb="xs" order={3}>GET /api/auth/google/login</Title>
          <Title mb="xs" order={3}>GET /api/auth/google/callback</Title>
          <Title mb="xs" order={3}>GET /api/auth/facebook/login</Title>
          <Title mb="xs" order={3}>GET /api/auth/facebook/callback</Title>

          <Text size="sm">
            Social login uses the same hosted SSO flow, with canonical callback-state parsing,
            CSRF binding, and public-session creation. These callbacks can also resume an OAuth flow
            when the login originated inside <code>/api/oauth/authorize</code>.
          </Text>
        </Box>

        <Box component="section" id="permissions">
          <Title mb="sm" order={2}>Permission APIs</Title>

          <Title mb="xs" order={3}>GET /api/users/[userId]/apps/[clientId]/permissions</Title>
          <Text size="sm">Reads a permission record for a user/client pair.</Text>
          <Text size="sm">Allowed via:</Text>
          <List spacing="xs">
            <List.Item>matching user-bound access token for the same client</List.Item>
            <List.Item>matching client token with <code>manage_permissions</code></List.Item>
            <List.Item>admin session</List.Item>
          </List>

          <Title mb="xs" mt="lg" order={3}>PUT /api/users/[userId]/apps/[clientId]/permissions</Title>
          <Text size="sm">Client-managed permission upsert. Requires a bearer token for the same client with <code>manage_permissions</code>.</Text>
          <Code block>
            {`PUT /api/users/{userId}/apps/{clientId}/permissions
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{
  "role": "user",
  "status": "approved"
}`}
          </Code>

          <Title mb="xs" mt="lg" order={3}>DELETE /api/users/[userId]/apps/[clientId]/permissions</Title>
          <Text size="sm">Client-managed revoke for the same client.</Text>

          <Title mb="xs" mt="lg" order={3}>GET /api/apps/[clientId]/users</Title>
          <Text size="sm">
            Lists every SSO account related to the client — a live consent or a permission record —
            joined with the account. This is how an application&apos;s own rights management sees a user
            before that user&apos;s first sign-in to it. Requires a <code>client_credentials</code> bearer
            token for the same client with <code>manage_permissions</code>: <code>401</code> without a valid
            token, <code>403</code> without the scope or for another client&apos;s id.
          </Text>
          <Code block>
            {`GET /api/apps/{clientId}/users?search=&page=1&limit=50
Authorization: Bearer MACHINE_ACCESS_TOKEN`}
          </Code>
          <Text size="sm">
            <code>search</code> matches email or name as a literal, case-insensitive substring;{' '}
            <code>limit</code> is at most 200. The response is{' '}
            <code>{'{ clientId, users, total, page, pages, limit }'}</code>; each user carries{' '}
            <code>id</code>, <code>email</code>, <code>name</code>, <code>status</code>,{' '}
            <code>emailVerified</code>, <code>picture</code>, <code>createdAt</code>,{' '}
            <code>lastLoginAt</code>, <code>consent</code> (<code>{'{ scope, grantedAt }'}</code> or{' '}
            <code>null</code>) and <code>permission</code> (the canonical permission DTO fields or{' '}
            <code>null</code>). No password hash or provider payload is ever included.
          </Text>

          <Title mb="xs" mt="lg" order={3}>POST /api/users/[userId]/apps/[clientId]/request-access</Title>
          <Text size="sm">Creates a pending access request for the same token subject and same token client.</Text>
          <Code block>
            {`POST /api/users/{userId}/apps/{clientId}/request-access
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{
  "email": "user@example.com",
  "name": "User Name"
}`}
          </Code>

          <Title mb="xs" mt="lg" order={3}>PUT /api/admin/users/[userId]/apps/[clientId]/permissions</Title>
          <Text size="sm">Admin-managed permission update.</Text>
          <Code block>
            {`PUT /api/admin/users/{userId}/apps/{clientId}/permissions
Cookie: admin-session=... or public-session=...
Content-Type: application/json

{
  "role": "admin",
  "status": "approved"
}`}
          </Code>

          <Title mb="xs" mt="lg" order={3}>DELETE /api/admin/users/[userId]/apps/[clientId]/permissions</Title>
          <Text size="sm">Admin-managed revoke. Returns a canonical revoked/none permission shape.</Text>
        </Box>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  )
}
