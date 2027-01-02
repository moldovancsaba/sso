import Link from 'next/link'
import {
  AccentPanel,
  DocsPageShell,
  GdsProse,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../../lib/docs-shell-config'

export default function ApiDocs() {
  return (
    <PublicShell {...getDocsShellProps('/docs/api')}>
      <DocsPageShell
        eyebrow="API Reference"
        footerNext={{ href: '/docs/api/endpoints', label: 'Endpoint reference' }}
        lead="Reference surface for OAuth, hosted auth, public sessions, and permission-management contracts."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs/api')}
        title="SSO API Reference"
      >
      <Stack gap="xl">
        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Overview</h2>
            <p>
              The SSO API combines OAuth 2.0 / OpenID Connect endpoints, public-user authentication,
              session-validation endpoints, and permission-management APIs.
            </p>
          </GdsProse>
        </Stack>

        <AccentPanel title="Current contract" tone="amber" variant="soft-outline">
          <GdsProse inheritColor size="sm">
            <p>
              OAuth token issuance happens through <code>/api/oauth/*</code>. Public login endpoints set
              a cookie-backed session and do not replace the OAuth token flow.
            </p>
          </GdsProse>
        </AccentPanel>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>API Areas</h2>

            <h3>OAuth / OIDC</h3>
            <ul>
              <li><code>GET /api/oauth/authorize</code> - start authorization-code flow</li>
              <li><code>POST /api/oauth/token</code> - exchange code or refresh token</li>
              <li><code>GET /api/oauth/userinfo</code> - get user claims from access token</li>
              <li><code>POST /api/oauth/revoke</code> - revoke token</li>
              <li><code>GET /api/oauth/logout</code> - logout from the hosted SSO session; <code>post_logout_redirect_uri</code> is followed only on an exact match with the client&apos;s registered <code>post_logout_redirect_uris</code> (send <code>client_id</code>), otherwise the user lands on <code>/</code></li>
              <li><code>GET /.well-known/openid-configuration</code> - OIDC discovery document</li>
              <li><code>GET /.well-known/jwks.json</code> - JWKS for token verification</li>
            </ul>

            <h3>Public Authentication</h3>
            <ul>
              <li><code>POST /api/public/register</code> - start a new account; the e-mailed link finishes it</li>
              <li><code>POST /api/public/login</code> - password login, sets <code>public-session</code></li>
              <li><code>POST /api/public/request-magic-link</code> - request email magic link</li>
              <li><code>POST /api/public/resend-verification</code> - send the link that confirms an address again</li>
              <li><code>POST /api/public/magic-login</code> - use an e-mailed link; called by the page <code>/magic-link</code></li>
              <li><code>POST /api/public/verify-pin</code> - complete a PIN-gated login</li>
              <li><code>GET /api/public/session</code> - session check of the SSO pages themselves</li>
            </ul>

            <h3>Social Login</h3>
            <ul>
              <li><code>GET /api/auth/google/login</code></li>
              <li><code>GET /api/auth/google/callback</code></li>
              <li><code>GET /api/auth/facebook/login</code></li>
              <li><code>GET /api/auth/facebook/callback</code></li>
            </ul>

            <h3>Permission APIs</h3>
            <ul>
              <li><code>GET /api/users/[userId]/apps/[clientId]/permissions</code> - read a permission record</li>
              <li><code>PUT /api/users/[userId]/apps/[clientId]/permissions</code> - app-managed permission update</li>
              <li><code>DELETE /api/users/[userId]/apps/[clientId]/permissions</code> - app-managed revoke</li>
              <li><code>GET /api/apps/[clientId]/users</code> - list the client&apos;s own users (machine token with <code>manage_permissions</code>)</li>
              <li><code>POST /api/users/[userId]/apps/[clientId]/request-access</code> - create pending access request</li>
              <li><code>PUT /api/admin/users/[userId]/apps/[clientId]/permissions</code> - admin-managed permission update</li>
              <li><code>DELETE /api/admin/users/[userId]/apps/[clientId]/permissions</code> - admin-managed revoke</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Important Behavior</h2>
            <ul>
              <li>Canonical permission roles are <code>none</code>, <code>user</code>, and <code>admin</code>.</li>
              <li>Canonical permission statuses are <code>pending</code>, <code>approved</code>, and <code>revoked</code>.</li>
              <li>Public session validation is cookie-based.</li>
              <li>OAuth-protected permission writes require a client token with <code>manage_permissions</code>.</li>
              <li>Access-request creation requires a user-bound token whose subject and client both match the request target.</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>See Also</h2>
            <ul>
              <li><Link href="/docs/api/endpoints">Endpoint reference</Link></li>
              <li><Link href="/docs/api/responses">Response formats</Link></li>
              <li><Link href="/docs/api/errors">Error reference</Link></li>
              <li><Link href="/docs/authentication">Authentication guide</Link></li>
            </ul>
          </GdsProse>
        </Stack>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  )
}
