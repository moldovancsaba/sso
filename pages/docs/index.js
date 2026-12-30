import Link from 'next/link';
import {
  AccentPanel,
  DocsPageShell,
  GdsProse,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../lib/docs-shell-config'

export default function DocsPage() {
  return (
    <PublicShell {...getDocsShellProps('/docs')}>
      <DocsPageShell
        eyebrow="Getting Started"
        lead="Current runtime guide for OAuth, hosted auth, and shared-domain session validation."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs')}
        title="DoneIsBetter SSO Documentation"
      >
      <Stack gap="xl">
        <AccentPanel title="Recommended default" tone="amber" variant="soft-outline">
          <GdsProse inheritColor size="sm">
            <p>
              Use OAuth 2.0 Authorization Code flow with OIDC claims. Public login endpoints create cookie-backed sessions, but they do not replace the OAuth token flow.
            </p>
            <p>
              Design / UI / UX SSOT lives in the shared <Link href="https://github.com/sovereignsquad/general-design-system">General Design System</Link>. Local styling in this repo should be treated as migration-state implementation, not the long-term design source of truth.
            </p>
          </GdsProse>
        </AccentPanel>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Current Capabilities</h2>
            <ul>
              <li>OAuth 2.0 / OpenID Connect authorization server</li>
              <li>Hosted public-user authentication with password, magic link, PIN, Google, and Facebook</li>
              <li>Centralized per-app authorization through <code>appPermissions</code></li>
              <li>Cookie-based SSO for shared subdomain deployments</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Canonical Runtime Contract</h2>
            <ul>
              <li>App-permission roles: <code>none</code>, <code>user</code>, <code>admin</code></li>
              <li>App-permission statuses: <code>pending</code>, <code>approved</code>, <code>revoked</code></li>
              <li>Admin cookie: <code>admin-session</code></li>
              <li>Public cookie: <code>public-session</code></li>
              <li>Apple Sign In, passkeys, SAML, and SCIM are not implemented today</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Choose Your Integration</h2>
            <ol>
              <li>
                <h3>OAuth2 / OIDC</h3>
                <p>Use this for most apps, especially external domains, SPAs, mobile apps, and server applications.</p>
                <pre><code>
                {`GET /api/oauth/authorize
  ?client_id=YOUR_CLIENT_ID
  &redirect_uri=https://yourapp.com/auth/callback
  &response_type=code
  &scope=openid%20profile%20email%20offline_access
  &state=RANDOM_STATE
  &nonce=RANDOM_NONCE
  &code_challenge=PKCE_CHALLENGE
  &code_challenge_method=S256`}
                </code></pre>
              </li>

              <li>
                <h3>Cookie-Based SSO</h3>
                <p>Use this only when your app shares the configured cookie domain with the SSO service.</p>
                <pre><code>
                {`GET /api/public/session
Cookie: public-session=...`}
                </code></pre>
              </li>

              <li>
                <h3>Permission-Aware Integrations</h3>
                <p>App access is not based on authentication alone. Check or manage the user’s permission record per client.</p>
                <pre><code>
                {`GET /api/users/{userId}/apps/{clientId}/permissions
Authorization: Bearer ACCESS_TOKEN`}
                </code></pre>
              </li>
            </ol>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Key Endpoints</h2>
            <ul>
              <li><code>GET /api/oauth/authorize</code></li>
              <li><code>POST /api/oauth/token</code></li>
              <li><code>GET /api/oauth/userinfo</code></li>
              <li><code>GET /api/public/session</code></li>
              <li><code>POST /api/public/login</code></li>
              <li><code>POST /api/public/request-magic-link</code></li>
              <li><code>POST /api/users/[userId]/apps/[clientId]/request-access</code></li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Read Next</h2>
            <ul>
              <li><Link href="/docs/quickstart">Quick Start</Link></li>
              <li><Link href="/docs/authentication">Authentication Guide</Link></li>
              <li><Link href="/docs/integration">Integration Options</Link></li>
              <li><Link href="/docs/api">API Reference</Link></li>
            </ul>
          </GdsProse>
        </Stack>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  );
}
