import Link from 'next/link';
import {
  AccentPanel,
  DocsPageShell,
  GdsProse,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../lib/docs-shell-config'

export default function Quickstart() {
  return (
    <PublicShell {...getDocsShellProps('/docs/quickstart')}>
      <DocsPageShell
        eyebrow="Getting Started"
        lead="The shortest safe path from client registration to a working OAuth integration."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs/quickstart')}
        title="Quick Start Guide"
      >
      <Stack gap="xl">
        <AccentPanel title="Recommended path" tone="amber" variant="soft-outline">
          <GdsProse inheritColor size="sm">
            <p>
              Use OAuth 2.0 Authorization Code flow. Do not treat the public password-login endpoint as a replacement for OAuth token issuance.
            </p>
            <p>
              If you are implementing login screens, auth forms, or app UI around this flow, follow the shared <Link href="https://github.com/sovereignsquad/general-design-system">General Design System</Link> as the authoritative cross-project design system.
            </p>
          </GdsProse>
        </AccentPanel>

        <Stack gap="stack-gap">
            <GdsProse>
              <h2>1. Register Your OAuth Client</h2>
              <p>Create an OAuth client in the SSO admin UI and store:</p>
            </GdsProse>
            <DocsCodeBlock code={`SSO_CLIENT_ID=your-client-id
SSO_CLIENT_SECRET=your-client-secret
SSO_REDIRECT_URI=https://yourapp.com/auth/callback`} />
        </Stack>

        <Stack gap="stack-gap">
            <GdsProse>
              <h2>2. Redirect to Authorization</h2>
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
              <p>Users can authenticate there with password, magic link, PIN, Google, or Facebook.</p>
              <p>
                On a first login the user also sees a consent screen. Allow returns <code>code</code> and{' '}
                <code>state</code> to your registered <code>redirect_uri</code>; Deny returns{' '}
                <code>error=access_denied</code> and <code>state</code>. The ID token always carries your{' '}
                <code>nonce</code>.
              </p>
            </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
            <GdsProse>
              <h2>3. Exchange the Code Server-Side</h2>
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
        </Stack>

        <Stack gap="stack-gap">
            <GdsProse>
              <h2>4. Use Tokens Correctly</h2>
              <ul>
                <li>Use <code>id_token</code> for identity claims.</li>
                <li>Use <code>access_token</code> for SSO API authorization.</li>
                <li>Refresh expired access tokens with <code>grant_type=refresh_token</code>.</li>
              </ul>
            </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
            <GdsProse>
              <h2>5. Check App Permission State</h2>
              <p>
                Authentication alone is not enough for per-app access. Check or manage permission state with the
                relevant permission endpoints.
              </p>
            </GdsProse>
        </Stack>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  );
}
