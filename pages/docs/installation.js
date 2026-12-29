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
// WHAT: Integration guide for developers adding SSO to their applications
// WHY: Developers need clear steps to integrate OAuth 2.0 SSO into their apps
// HOW: Provides step-by-step setup, environment configuration, and verification

export default function Installation() {
  return (
    <PublicShell {...getDocsShellProps('/docs/installation')}>
      <DocsPageShell
        eyebrow="Integration Guide"
        lead="Step-by-step setup for integrating OAuth-based SSO into an external application."
        meta={createDocsVersionMeta('SSO Version')}
        sideRail={getDocsSideRail('/docs/installation')}
        title="Integration Guide"
      >
      <Stack gap="xl">
        <Stack gap="stack-gap">
            <GdsProse>
              <h2>Overview</h2>
              <p>
                This guide walks you through integrating the SSO service into your application using OAuth 2.0.
                Follow these steps to enable secure authentication for your users.
              </p>
            </GdsProse>
            <AccentPanel title="Important" tone="red" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <p>
                  This guide is for application developers integrating with the SSO service, not for deploying the SSO service itself.
                </p>
              </GdsProse>
            </AccentPanel>
        </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Prerequisites</h2>
              <ul>
                <li>Node.js 18.x or higher (for backend token exchange)</li>
                <li>A web application (React, Vue, vanilla JS, etc.)</li>
                <li>HTTPS-enabled domain (required for production)</li>
                <li>Email access to contact SSO admin</li>
              </ul>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Step 1: Register Your Application</h2>
              <p>Before you can integrate, you must register your application with the SSO admin:</p>
              <ol>
                <li>Contact SSO admin: <code>sso@doneisbetter.com</code></li>
                <li>Provide the following information:
                  <ul>
                    <li><strong>Application Name:</strong> e.g., &quot;MyApp Production&quot;</li>
                    <li><strong>Redirect URIs:</strong> e.g., <code>https://myapp.com/api/auth/callback</code></li>
                    <li><strong>Allowed Origins:</strong> e.g., <code>https://myapp.com</code></li>
                    <li><strong>Application Description:</strong> Brief description of your app</li>
                  </ul>
                </li>
                <li>Wait for approval (typically within 24 hours)</li>
                <li>Receive your <code>client_id</code> and <code>client_secret</code></li>
              </ol>
            </GdsProse>
            <AccentPanel title="Local development note" tone="amber" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <p>
                  For local development, use <code>http://localhost:PORT/api/auth/callback</code> as your redirect URI. Localhost origins are automatically allowed.
                </p>
              </GdsProse>
            </AccentPanel>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Step 2: Install Dependencies</h2>
              <p>Install required packages for OAuth 2.0 token handling:</p>
            </GdsProse>
            <DocsCodeBlock code={`# For Node.js/Express backend
npm install jsonwebtoken

# Optional: For making HTTP requests
npm install node-fetch  # or axios

# For Next.js projects (already includes fetch)
npm install jsonwebtoken`} />
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Step 3: Configure Environment Variables</h2>
              <p>Create a <code>.env</code> file in your project root (backend only):</p>
            </GdsProse>
            <DocsCodeBlock code={`# .env (Backend - NEVER commit this file!)

# OAuth 2.0 Credentials (from SSO admin)
SSO_CLIENT_ID=your_client_id_here
SSO_CLIENT_SECRET=your_client_secret_here
SSO_REDIRECT_URI=https://yourapp.com/api/auth/callback

# SSO Service Configuration
SSO_BASE_URL=https://sso.doneisbetter.com

# Session Configuration
SESSION_SECRET=your_random_secret_here
NODE_ENV=production

# Development override (optional)
# SSO_REDIRECT_URI=http://localhost:3000/api/auth/callback`} />
            <GdsProse>
              <h3>Generate Session Secret</h3>
            </GdsProse>
            <DocsCodeBlock code={`# Generate a secure random secret
openssl rand -base64 32`} />
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Step 4: Implement OAuth 2.0 Flow</h2>
              <p>Follow the implementation guide for your framework:</p>
              <ul>
                <li><Link href="/docs/examples/react">React Integration Example</Link></li>
                <li><Link href="/docs/examples/vue">Vue.js Integration Example</Link></li>
                <li><Link href="/docs/examples/vanilla">Vanilla JS Integration Example</Link></li>
              </ul>
              <p>Or implement manually by following the <Link href="/docs/authentication">OAuth 2.0 Authentication Flow</Link> guide.</p>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Step 5: Test Your Integration</h2>
              <h3>Development Testing</h3>
              <ol>
                <li>Start your application: <code>npm run dev</code></li>
                <li>Navigate to your login page</li>
                <li>Click &quot;Sign in with SSO&quot;</li>
                <li>You should be redirected to <code>https://sso.doneisbetter.com</code></li>
                <li>Login with test credentials (provided by SSO admin)</li>
                <li>Verify you&apos;re redirected back to your app</li>
                <li>Check that user info is displayed correctly</li>
              </ol>

              <h3>Verify Token Exchange</h3>
            </GdsProse>
            <DocsCodeBlock code={`// Add logging to your OAuth callback handler
console.log('Authorization code received:', code);
console.log('Tokens received:', { access_token, id_token, refresh_token });

// Decode ID token to verify identity claims
const decoded = jwt.decode(id_token);
console.log('User info:', decoded);
console.log('Permission should come from your backend session endpoint, not directly from decoded ID token claims.');`} />
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Step 6: Request Production Access</h2>
              <p>Once testing is complete, request production access approval:</p>
              <ol>
                <li>Test your application thoroughly in development</li>
                <li>Login and verify OAuth flow works correctly</li>
                <li>Test token refresh and logout</li>
                <li>Contact SSO admin to register your production domain</li>
                <li>Update environment variables with production values</li>
                <li>Deploy your application</li>
                <li>Request SSO admin to grant you &quot;approved&quot; permission status</li>
              </ol>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Common Integration Issues</h2>
              <h3>Redirect URI Mismatch</h3>
              <p><strong>Error:</strong> <code>redirect_uri_mismatch</code></p>
              <p><strong>Solution:</strong> Ensure your <code>SSO_REDIRECT_URI</code> exactly matches what you registered with SSO admin (including protocol and path).</p>

              <h3>Origin Not Allowed</h3>
              <p><strong>Error:</strong> CORS error in browser console</p>
              <p><strong>Solution:</strong> Contact SSO admin to register your origin. See <Link href="/docs/security/cors">CORS Configuration</Link>.</p>

              <h3>Invalid Client</h3>
              <p><strong>Error:</strong> <code>invalid_client</code></p>
              <p><strong>Solution:</strong> Verify your <code>client_id</code> and <code>client_secret</code> are correct.</p>

              <h3>Token Exchange Fails</h3>
              <p><strong>Error:</strong> 401 from token endpoint</p>
              <p><strong>Solutions:</strong></p>
              <ul>
                <li>Ensure token exchange happens on backend (not frontend)</li>
                <li>Verify <code>client_secret</code> is not exposed in browser</li>
                <li>Check authorization code is used within 10 minutes</li>
                <li>Confirm code hasn&apos;t been used already (single-use)</li>
              </ul>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Next Steps</h2>
              <ul>
                <li>✅ Review <Link href="/docs/security/best-practices">Security Best Practices</Link></li>
                <li>✅ Implement <Link href="/docs/session-management">Token Refresh</Link> for seamless sessions</li>
                <li>✅ Handle <Link href="/docs/app-permissions">App Permission Status</Link> (pending/approved/revoked)</li>
                <li>✅ Set up <Link href="/docs/error-handling">Error Handling</Link> for production</li>
                <li>✅ Review <Link href="/docs/api/endpoints">API Reference</Link> for additional endpoints</li>
              </ul>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Support</h2>
              <p>Need help with integration?</p>
              <ul>
                <li>Email: <code>sso@doneisbetter.com</code></li>
                <li>Documentation: <Link href="/docs">SSO Documentation</Link></li>
                <li>API Reference: <Link href="/docs/api">API Docs</Link></li>
              </ul>
            </GdsProse>
          </Stack>
        
      </Stack>
      </DocsPageShell>
    </PublicShell>
  );
}
