import { DocsPageShell, GdsProse, PublicShell, Stack } from '@sovereignsquad/gds-core/server'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../../lib/docs-shell-config'

export default function ApiErrors() {
  return (
    <PublicShell {...getDocsShellProps('/docs/api/errors')}>
      <DocsPageShell
        eyebrow="API Reference"
        footerNext={{ href: '/docs/api/responses', label: 'Response formats' }}
        lead="Error taxonomy for OAuth, public authentication, permissions, and social login flows."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs/api/errors')}
        title="API Error Reference"
      >
      <Stack gap="xl">
        <Stack gap="stack-gap">
          <GdsProse>
            <h2>OAuth Errors</h2>
            <p>Authorization and token endpoints use standard OAuth-style error responses.</p>

            <h3><code>invalid_request</code></h3>
            <p>Missing required parameters or malformed input.</p>

            <h3><code>invalid_client</code></h3>
            <p>Unknown client, suspended client, or invalid client authentication.</p>

            <h3><code>invalid_scope</code></h3>
            <p>Requested scope is not allowed for the client.</p>

            <h3><code>invalid_grant</code></h3>
            <p>Expired, reused, or invalid authorization code or refresh token. Also returned, with <code>error_description</code> &quot;The authorization grant is no longer valid&quot;, when the user behind a code or refresh token is disabled or no longer exists.</p>

            <h3><code>access_denied</code></h3>
            <p>User denied the flow or the authorization request could not proceed.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Public Authentication Errors</h2>

            <h3><code>401 invalid_credentials</code></h3>
            <p>The password sign-in did not work. The answer is the same for every cause.</p>

            <h3><code>403 email_not_verified</code></h3>
            <p>The password is right, but the address of this new account is not confirmed yet. <code>POST /api/public/resend-verification</code> sends the link again.</p>

            <h3><code>410 already_used</code>, <code>410 expired</code>, <code>400 invalid_token</code></h3>
            <p>An e-mailed link that cannot be used. The person asks for a new one.</p>

            <h3><code>403 account_disabled</code></h3>
            <p>The account is disabled by an administrator. Password and PIN sign-in answer this only after the password matched; Google and Facebook sign-in redirect to <code>/login?error=account_disabled</code>. A disabled user&apos;s existing session counts as no session.</p>

            <h3><code>401 No active session found</code></h3>
            <p>Returned by <code>GET /api/public/session</code> when the cookie is missing or invalid.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Permission and Access Errors</h2>

            <h3><code>403 Forbidden</code></h3>
            <p>Returned when the bearer token is valid but is not authorized for the requested user/client combination.</p>

            <h3><code>404 No permission record found</code></h3>
            <p>Returned by permission reads when no record exists for the specified user/client pair.</p>

            <h3><code>404 Client not found</code></h3>
            <p>Returned when the target OAuth client does not exist.</p>

            <h3><code>400 Invalid role</code></h3>
            <p>Role must be one of <code>none</code>, <code>user</code>, <code>admin</code>.</p>

            <h3><code>400 Invalid status</code></h3>
            <p>Status must be one of <code>pending</code>, <code>approved</code>, <code>revoked</code>.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Social Login Errors</h2>

            <h3><code>google_invalid_state</code> / <code>facebook_invalid_state</code></h3>
            <p>Callback state is missing, malformed, expired, or no longer matches the CSRF cookie.</p>

            <h3><code>google_callback_failed</code> / <code>facebook_callback_failed</code></h3>
            <p>Provider callback failed after redirect.</p>

            <h3><code>google_no_email</code> / <code>facebook_no_email</code></h3>
            <p>The provider account did not supply a usable email claim for account linking.</p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>Rate Limits and Retry Behavior</h2>
            <p>Some endpoints return HTTP <code>429</code> with retry guidance. Authentication clients should treat 429 responses as transient and retry later.</p>
          </GdsProse>
        </Stack>
      </Stack>
      </DocsPageShell>
    </PublicShell>
  )
}
