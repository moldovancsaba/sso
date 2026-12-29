import Link from 'next/link';
import {
  AccentPanel,
  DocsPageShell,
  GdsProse,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'
import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../../lib/docs-shell-config'
// WHAT: CORS configuration documentation for SSO OAuth 2.0 integration
// WHY: Developers need to understand CORS setup for cross-origin SSO requests
// HOW: Explains SSO CORS policy, registration process, and client-side configuration

export default function SecurityCORS() {
  return (
    <PublicShell {...getDocsShellProps('/docs/security/cors')}>
      <DocsPageShell
        eyebrow="Security"
        lead="Allowed origin rules, browser behavior, and safe expectations for cross-origin SSO consumers."
        meta={createDocsVersionMeta('SSO Version')}
        sideRail={getDocsSideRail('/docs/security/cors')}
        title="CORS Configuration"
      >
      <Stack gap="xl">
        <Stack gap="stack-gap">
            <GdsProse>
              <h2>Overview</h2>
              <p>
                Cross-Origin Resource Sharing (CORS) allows your application to make secure requests to the SSO service
                from a different origin (domain). This is essential for OAuth 2.0 flows and API interactions.
              </p>
            </GdsProse>
            <AccentPanel title="Important" tone="red" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <p>
                  Only origins configured on the SSO deployment itself (via the <code>SSO_ALLOWED_ORIGINS</code> environment variable) receive a matching <code>Access-Control-Allow-Origin</code> header. If your origin isn&apos;t in that list, the browser will block your JavaScript from reading SSO API responses even though the request itself reaches the server.
                </p>
              </GdsProse>
            </AccentPanel>
        </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>SSO CORS Policy</h2>
              <p>The SSO service implements the following CORS policy:</p>
              <ul>
                <li>✅ <strong>Allowed Origins:</strong> Only origins listed verbatim in the server&apos;s <code>SSO_ALLOWED_ORIGINS</code> configuration. There is no wildcard: a <code>*</code> entry matches nothing, because a reflected origin alongside <code>Access-Control-Allow-Credentials</code> would let any site read authenticated responses</li>
                <li>✅ <strong>Credentials:</strong> Cookies are allowed (<code>Access-Control-Allow-Credentials: true</code>)</li>
                <li>✅ <strong>Methods:</strong> GET, POST, PUT, DELETE, OPTIONS</li>
                <li>✅ <strong>Headers:</strong> Content-Type, Authorization</li>
              </ul>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Registering Your Origin</h2>
              <p>
                CORS origins are not self-service — they&apos;re set directly in the SSO deployment&apos;s <code>SSO_ALLOWED_ORIGINS</code> environment variable (a comma-separated list) by whoever operates that deployment. To get your origin added:
              </p>
              <ol>
                <li>Determine your application&apos;s origin(s) (e.g., <code>https://myapp.com</code>) — must be HTTPS in production</li>
                <li>Ask the operator of your SSO deployment to add it to <code>SSO_ALLOWED_ORIGINS</code> and restart/redeploy the service</li>
              </ol>
            </GdsProse>
            <AccentPanel title="Local development note" tone="red" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <p>
                  CORS has no automatic <code>localhost</code> allowance. The default <code>SSO_ALLOWED_ORIGINS</code> only includes the service&apos;s production domains, so a locally-run frontend needs its own origin (e.g. <code>http://localhost:3000</code>) added to that variable in the SSO instance it&apos;s calling — typically via <code>.env.local</code> on a local SSO instance.
                </p>
              </GdsProse>
            </AccentPanel>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>CORS Headers in SSO Responses</h2>
              <p>When your origin is in <code>SSO_ALLOWED_ORIGINS</code>, the SSO service includes these headers in responses:</p>
            </GdsProse>
            <DocsCodeBlock code={`// Example SSO Response Headers
HTTP/1.1 200 OK
Access-Control-Allow-Origin: https://myapp.com
Access-Control-Allow-Credentials: true
Access-Control-Allow-Methods: GET,POST,PUT,DELETE,OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization
Vary: Origin`} />
            <GdsProse>
              <p>
                <strong>If your origin is NOT in the allowlist</strong>, there is no distinct error response — the request is still processed by the server, and the response still comes back with a <code>200</code> (or whatever status the endpoint would normally return). The only difference is that the response carries no <code>Access-Control-Allow-Origin</code> header at all, so the <strong>browser</strong> refuses to let your JavaScript read the response body. This shows up as a CORS error in the browser console, not as an HTTP error status.
              </p>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Client-Side CORS Configuration</h2>
              <h3>Fetch API (Recommended)</h3>
            </GdsProse>
            <DocsCodeBlock code={`// WHY: Include credentials (cookies) in cross-origin requests

const response = await fetch('https://sso.doneisbetter.com/api/public/session', {
  method: 'GET',
  credentials: 'include', // REQUIRED: Sends HTTP-only cookies
  headers: {
    'Content-Type': 'application/json'
  }
});

const data = await response.json();`} />

            <GdsProse>
              <h3>Axios</h3>
            </GdsProse>
            <DocsCodeBlock code={`import axios from 'axios';

// Global configuration
axios.defaults.withCredentials = true;

// Per-request configuration
const response = await axios.get(
  'https://sso.doneisbetter.com/api/public/session',
  { withCredentials: true }
);`} />

            <GdsProse>
              <h3>XMLHttpRequest (Legacy)</h3>
            </GdsProse>
            <DocsCodeBlock code={`const xhr = new XMLHttpRequest();
xhr.withCredentials = true; // REQUIRED for cookies
xhr.open('GET', 'https://sso.doneisbetter.com/api/public/session');
xhr.send();`} />
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Backend CORS Configuration (Your App)</h2>
              <p>If your backend needs to call SSO APIs, no CORS configuration is needed—server-to-server requests bypass CORS entirely.</p>
              <p>However, if your frontend calls <em>your</em> backend, which then calls SSO, configure CORS on your backend:</p>

              <h3>Express.js</h3>
            </GdsProse>
            <DocsCodeBlock code={`const cors = require('cors');

app.use(cors({
  origin: 'https://yourfrontend.com', // Your frontend origin
  credentials: true // Allow cookies
}));`} />

            <GdsProse>
              <h3>Next.js API Routes</h3>
            </GdsProse>
            <DocsCodeBlock code={`// pages/api/auth/[...].js
export default function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', 'https://yourfrontend.com');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Handle actual request
}`} />
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Common CORS Errors</h2>
              <h3>Error: Browser console shows a CORS / cross-origin error</h3>
              <p><strong>Cause:</strong> Your origin is not in the SSO deployment&apos;s <code>SSO_ALLOWED_ORIGINS</code> configuration, so the response comes back without a matching <code>Access-Control-Allow-Origin</code> header and the browser withholds it from your JavaScript.</p>
              <p><strong>Solution:</strong> Ask the operator of your SSO deployment to add your origin to <code>SSO_ALLOWED_ORIGINS</code>.</p>

              <h3>Error: &quot;Credentials flag not set&quot;</h3>
              <p><strong>Cause:</strong> You&apos;re not sending <code>credentials: &apos;include&apos;</code> in requests.</p>
              <p><strong>Solution:</strong> Add <code>credentials: &apos;include&apos;</code> to fetch calls or <code>withCredentials: true</code> to Axios.</p>

              <h3>Error: &quot;Preflight request failed&quot;</h3>
              <p><strong>Cause:</strong> OPTIONS preflight request is being blocked.</p>
              <p><strong>Solution:</strong> Ensure your origin is registered and you&apos;re using HTTPS (not HTTP) in production.</p>
            </GdsProse>
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Testing CORS Configuration</h2>
            </GdsProse>
            <DocsCodeBlock code={`// Test if your origin is allowed
fetch('https://sso.doneisbetter.com/api/health', {
  method: 'GET',
  credentials: 'include'
})
  .then(response => {
    console.log('CORS OK:', response.ok);
    console.log('Headers:', response.headers.get('Access-Control-Allow-Origin'));
  })
  .catch(error => {
    console.error('CORS Error:', error);
  });`} />
          </Stack>

          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Summary</h2>
              <ul>
                <li>☑️ Ask your SSO deployment&apos;s operator to add your origin to <code>SSO_ALLOWED_ORIGINS</code></li>
                <li>☑️ Always use <code>credentials: &apos;include&apos;</code> for API requests</li>
                <li>☑️ Use HTTPS in production (HTTP only for localhost development)</li>
                <li>☑️ Test CORS configuration before going live</li>
              </ul>
            </GdsProse>
            <AccentPanel title="Related Resources" tone="red" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <ul>
                  <li><Link href="/docs/quickstart">Quick Start Guide</Link></li>
                  <li><Link href="/docs/security/best-practices">Security Best Practices</Link></li>
                  <li><Link href="/docs/api/endpoints">API Reference</Link></li>
                </ul>
              </GdsProse>
            </AccentPanel>
          </Stack>
        
      </Stack>
      </DocsPageShell>
    </PublicShell>
  );
}
