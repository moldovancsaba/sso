import { DocsPageShell, GdsProse, PublicShell, Stack } from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../../lib/docs-shell-config'

export default function ApiResponses() {
  return (
    <PublicShell {...getDocsShellProps('/docs/api/responses')}>
      <DocsPageShell
        eyebrow="API Reference"
        footerNext={{ href: '/docs/api/errors', label: 'Error reference' }}
        lead="Canonical response shapes for tokens, sessions, registration, permissions, and errors."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs/api/responses')}
        title="API Response Formats"
      >
      <Stack gap="xl">
        <Stack gap="stack-gap">
          <GdsProse>
            <h2>OAuth Token Response</h2>
          </GdsProse>
          <DocsCodeBlock code={`{
  "access_token": "JWT_ACCESS_TOKEN",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "REFRESH_TOKEN",
  "id_token": "JWT_ID_TOKEN"
}`} />
          <GdsProse>
            <p>
              <code>access_token</code> is used for API authorization. <code>id_token</code> carries identity claims.
              <code>refresh_token</code> is used to obtain a new access token without re-authentication.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>ID Token Claims</h2>
          </GdsProse>
          <DocsCodeBlock code={`{
  "sub": "user-uuid",
  "email": "user@example.com",
  "name": "User Name",
  "email_verified": true,
  "iss": "https://sso.doneisbetter.com",
  "aud": "YOUR_CLIENT_ID",
  "exp": 1234567890,
  "iat": 1234560000
}`} />
          <GdsProse>
            <p>
              Use <code>sub</code> as the key of your user. <code>email_verified</code> is <code>true</code> only
              when the person proved that the inbox is theirs, so it can be <code>false</code>.
            </p>
            <p>
              App-level permission state is not the same thing as public-user authentication state.
              If your app depends on per-app access or per-app role, also read the permission APIs.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Public Session Validation</h2>
          </GdsProse>
          <DocsCodeBlock code={`{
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
}`} />
          <GdsProse>
            <p>This is the response shape for <code>GET /api/public/session</code>.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Registration Response</h2>
          </GdsProse>
          <DocsCodeBlock code={`{
  "success": true,
  "message": "Registration successful",
  "user": {
    "id": "user-uuid",
    "email": "user@example.com",
    "name": "User Name",
    "role": "user",
    "createdAt": "2026-05-11T10:00:00.000Z"
  }
}`} />
          <GdsProse>
            <p>Returned with status <code>201</code> for a new e-mail. Registration only creates accounts: an e-mail that already exists, whatever its login methods, answers <code>409</code> with <code>{'{"error": "account_exists", "message": "An account with this e-mail already exists. Sign in, or use Forgot password to set a password."}'}</code>, sets no session and changes nothing.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Permission Record Response</h2>
          </GdsProse>
          <DocsCodeBlock code={`{
  "userId": "user-uuid",
  "clientId": "client-uuid",
  "appName": "Launchmass",
  "hasAccess": true,
  "status": "approved",
  "role": "admin",
  "requestedAt": "2026-05-11T10:00:00.000Z",
  "grantedAt": "2026-05-11T10:05:00.000Z",
  "grantedBy": "admin-uuid",
  "createdAt": "2026-05-11T10:00:00.000Z",
  "updatedAt": "2026-05-11T10:05:00.000Z"
}`} />
          <GdsProse>
            <p>Canonical permission roles are <code>none</code>, <code>user</code>, <code>admin</code>. Canonical statuses are <code>pending</code>, <code>approved</code>, <code>revoked</code>.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Access Request Response</h2>
          </GdsProse>
          <DocsCodeBlock code={`{
  "message": "Access request created",
  "permission": {
    "userId": "user-uuid",
    "clientId": "client-uuid",
    "appName": "Launchmass",
    "hasAccess": false,
    "status": "pending",
    "role": "none",
    "requestedAt": "2026-05-11T10:00:00.000Z"
  }
}`} />
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Error Shapes</h2>
            <p>OAuth endpoints use RFC-style errors:</p>
          </GdsProse>
          <DocsCodeBlock code={`{
  "error": "invalid_grant",
  "error_description": "Authorization code expired or invalid"
}`} />
          <GdsProse>
            <p>Application endpoints usually use simple JSON error messages:</p>
          </GdsProse>
          <DocsCodeBlock code={`{
  "error": "Forbidden",
  "message": "Access token client does not match requested client"
}`} />
        </Stack>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  )
}
