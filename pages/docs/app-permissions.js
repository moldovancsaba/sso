import Link from 'next/link';
import {
  AccentPanel,
  DocsPageShell,
  GdsProse,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'
// WHAT: App Permissions documentation explaining permission lifecycle
// WHY: Developers need to understand how app-level permissions work in SSO
// HOW: Explains pending → approved → revoked states and role management

import { createDocsVersionMeta, getDocsShellProps, getDocsSideRail } from '../../lib/docs-shell-config'

export default function AppPermissions() {
  return (
    <PublicShell {...getDocsShellProps('/docs/app-permissions')}>
      <DocsPageShell
        eyebrow="Authorization"
        lead="Canonical permission states, role semantics, and lifecycle behavior for application access."
        meta={createDocsVersionMeta('API Version')}
        sideRail={getDocsSideRail('/docs/app-permissions')}
        title="App Permissions"
      >
      <Stack gap="xl">
        <Stack gap="stack-gap">
            <GdsProse>
              <h2>Overview</h2>
              <p>
                DoneIsBetter SSO implements <strong>app-level permission control</strong> to manage which users 
                can access which applications. This is a centralized authorization layer separate from authentication.
              </p>
              <p><strong>Key Concepts:</strong></p>
              <ul>
                <li><strong>Authentication</strong> - User proves their identity (login)</li>
                <li><strong>Authorization</strong> - SSO decides if user can access specific app</li>
                <li><strong>App Permission</strong> - Per-user, per-app access control record</li>
                <li><strong>Permission Status</strong> - Canonical states: pending, approved, revoked</li>
                <li><strong>No Record</strong> - Represented operationally as no permission record and surfaced as <code>status: &quot;none&quot;</code> in some read APIs</li>
                <li><strong>App Role</strong> - User&apos;s role within app: user or admin</li>
              </ul>
            </GdsProse>
            <AccentPanel title="Important" tone="amber" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <p>
                  The app-permission contract lives in permission APIs, not in the OIDC <code>id_token</code>.
                </p>
              </GdsProse>
            </AccentPanel>
        </Stack>

          {/* WHAT: Permission lifecycle diagram */}
          {/* WHY: Visual understanding of state transitions */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Permission Lifecycle</h2>
            </GdsProse>
            <DocsCodeBlock
              code={`           ┌──────────┐
           │   none   │  Initial state - no permission record exists
           └────┬─────┘
                │
                │ User attempts OAuth login
                ↓
           ┌──────────┐
           │ pending  │  Auto-created on first login attempt
           └────┬─────┘  Status: User waiting for admin approval
                │
                │ SSO Admin grants access
                ↓
           ┌──────────┐
           │ approved │  Status: User can access app
           └────┬─────┘  Role: 'user' or 'admin'
                │
                │ SSO Admin revokes access
                ↓
           ┌──────────┐
           │ revoked  │  Status: Access denied
           └──────────┘  Can be re-approved later`}
              language="text"
              title="Permission lifecycle"
              withCopy={false}
            />
          </Stack>

          {/* WHAT: Detailed explanation of each status */}
          {/* WHY: Developers need to know how to handle each state */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Permission Statuses</h2>
              
              <h3>none (No Permission Record)</h3>
              <ul>
                <li><strong>Meaning:</strong> User has never attempted to access this app</li>
                <li><strong>What happens during OAuth:</strong> SSO creates a <code>pending</code> record automatically</li>
                <li><strong>User experience:</strong> First login attempt shows &quot;Access Pending Approval&quot; message</li>
                <li><strong>Next step:</strong> SSO admin reviews and approves/denies</li>
              </ul>

              <h3>pending (Awaiting Admin Approval)</h3>
              <ul>
                <li><strong>Meaning:</strong> User requested access, waiting for SSO admin decision</li>
                <li><strong>Database record:</strong>
                  <pre><code>
                {`{
  userId: "550e8400-e29b-41d4-a716-446655440000",
  clientId: "your-app-client-id",
  status: "pending",
  role: "none",
  createdAt: "2025-10-15T12:00:00.000Z",
  updatedAt: "2025-10-15T12:00:00.000Z"
}`}
              </code></pre>
                </li>
                <li><strong>User experience:</strong> SSO shows: &quot;Your access request is pending approval. An admin will review your request shortly.&quot;</li>
                <li><strong>OAuth flow:</strong> Authorization stops at permission check, no code issued</li>
                <li><strong>How to approve:</strong> SSO admin uses Admin Panel → Users → App Permissions → Grant Access</li>
              </ul>

              <h3>approved (Access Granted)</h3>
              <ul>
                <li><strong>Meaning:</strong> User has active permission to access app</li>
                <li><strong>Database record:</strong>
                  <pre><code>
                {`{
  userId: "550e8400-e29b-41d4-a716-446655440000",
  clientId: "your-app-client-id",
  status: "approved",
  role: "admin",  // or "user"
  grantedAt: "2025-10-15T14:30:00.000Z",
  grantedBy: "admin-user-uuid",
  createdAt: "2025-10-15T12:00:00.000Z",
  updatedAt: "2025-10-15T14:30:00.000Z"
}`}
              </code></pre>
                </li>
                <li><strong>User experience:</strong> OAuth completes successfully, user redirected to app</li>
                <li><strong>Token payload:</strong> OAuth tokens establish identity, but app-permission status and app role should still be read from permission APIs when authorization matters</li>
                <li><strong>Duration:</strong> Indefinite until revoked or role changed</li>
              </ul>

              <h3>revoked (Access Removed)</h3>
              <ul>
                <li><strong>Meaning:</strong> User previously had access but it was removed</li>
                <li><strong>Database record:</strong>
                  <pre><code>
                {`{
  userId: "550e8400-e29b-41d4-a716-446655440000",
  clientId: "your-app-client-id",
  status: "revoked",
  role: "none",  // Cleared when revoked
  revokedAt: "2025-10-15T16:00:00.000Z",
  revokedBy: "admin-user-uuid",
  createdAt: "2025-10-15T12:00:00.000Z",
  updatedAt: "2025-10-15T16:00:00.000Z"
}`}
              </code></pre>
                </li>
                <li><strong>User experience:</strong> SSO shows: &quot;Your access to this application has been revoked. Contact support if you believe this is an error.&quot;</li>
                <li><strong>Existing tokens:</strong> Remain valid until expiry (1 hour for access tokens)</li>
                <li><strong>Can be re-approved:</strong> Yes, SSO admin can grant access again</li>
              </ul>
            </GdsProse>
          </Stack>

          {/* WHAT: App-level roles explanation */}
          {/* WHY: Clarify difference between SSO admin and app-level roles */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>App-Level Roles</h2>
              <p>
                App permissions include a <code>role</code> field that defines the user&apos;s permissions <strong>within your app</strong> (not SSO itself).
              </p>
              
              <h3>Role: &quot;user&quot; (Standard Access)</h3>
              <ul>
                <li>Default role for most users</li>
                <li>Can access app features but not admin functions</li>
                <li>Your app should persist the validated permission response if it needs app-role decisions later in the request lifecycle</li>
                <li>Example use: Regular users in Launchmass can view/edit their own pages</li>
              </ul>

              <h3>Role: &quot;admin&quot; (Elevated Access)</h3>
              <ul>
                <li>Granted by SSO admin for trusted users</li>
                <li>Can access app&apos;s administrative features</li>
                <li>Your app should treat this as an app-permission concept, not as a generic identity claim</li>
                <li>Example use: Admins in Launchmass can manage all users and organizations</li>
              </ul>
            </GdsProse>

            <AccentPanel title="Important Distinction" tone="amber" variant="soft-outline">
              <GdsProse inheritColor size="sm">
                <p>
                  <strong>SSO Admin</strong> manages the SSO service itself and grants app permissions.
                </p>
                <p>
                  <strong>App Admin</strong> is a user with <code>role: &quot;admin&quot;</code> for a specific app and manages app features.
                </p>
                <p>
                  These are separate. An SSO admin might not have any app permissions, and an app admin might not be an SSO admin.
                </p>
              </GdsProse>
            </AccentPanel>
          </Stack>

          {/* WHAT: How apps should handle permissions */}
          {/* WHY: Implementation guidance for developers */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Handling Permissions in Your App</h2>
              
              <h3>1. During OAuth Callback</h3>
              <p>Extract identity from the ID token after token exchange, then validate app permission separately when your app needs authorization state:</p>
            </GdsProse>
            <DocsCodeBlock code={`// After POST /api/oauth/token
const { access_token, id_token } = await tokenResponse.json();
const jwt = require('jsonwebtoken');
const userInfo = jwt.decode(id_token);

// Store in your app's session
req.session.userId = userInfo.sub;
req.session.email = userInfo.email;
req.session.userType = userInfo.user_type;

// Validate app-level permission explicitly
const permissionResponse = await fetch(
  \`https://sso.doneisbetter.com/api/users/\${userInfo.sub}/apps/\${process.env.SSO_CLIENT_ID}/permissions\`,
  {
    headers: {
      Authorization: \`Bearer \${access_token}\`
    }
  }
);

const permission = await permissionResponse.json();
req.session.appRole = permission.role;
req.session.appStatus = permission.status;`} />

            <GdsProse>
              <h3>2. Protecting Admin Routes</h3>
              <p>Use the validated app-permission role from your own session to guard admin-only features:</p>
            </GdsProse>
            <DocsCodeBlock code={`// Middleware for admin-only routes
function requireAppAdmin(req, res, next) {
  if (req.session.appRole !== 'admin' || req.session.appStatus !== 'approved') {
    return res.status(403).json({
      error: 'Admin access required'
    });
  }
  next();
}

// Use on admin routes
app.get('/admin/users', requireAppAdmin, (req, res) => {
  // Only app admins can access
});`} />

            <GdsProse>
              <h3>3. Periodic Permission Validation</h3>
              <p>Check if user still has access (in case of revocation):</p>
            </GdsProse>
            <DocsCodeBlock code={`// Run periodically or on sensitive operations
async function validateAppAccess(req, res, next) {
  const accessToken = req.session.accessToken;
  
  // Validate permission with SSO
  const validation = await fetch(
    \`https://sso.doneisbetter.com/api/users/\${req.session.userId}/apps/\${process.env.SSO_CLIENT_ID}/permissions\`,
    {
    headers: {
      'Authorization': \`Bearer \${accessToken}\`
    }
    }
  );
  
  if (!validation.ok) {
    // Permission lookup failed, token expired, or caller is no longer authorized
    req.session.destroy();
    return res.redirect('/login');
  }

  const permission = await validation.json();
  if (permission.status !== 'approved' || permission.role === 'none') {
    req.session.destroy();
    return res.redirect('/access-pending');
  }
  
  next();
}

// Use on critical operations
app.post('/admin/delete-user', requireAppAdmin, validateAppAccess, async (req, res) => {
  // Double-check user still has admin access
});`} />
          </Stack>

          {/* WHAT: Permission management by SSO admins */}
          {/* WHY: Explain how permissions are granted/revoked */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Managing Permissions (SSO Admins)</h2>
              <p>
                SSO administrators manage app permissions through the Admin Panel at{' '}
                <Link href="https://sso.doneisbetter.com/admin">https://sso.doneisbetter.com/admin</Link>
              </p>

              <h3>Viewing User&apos;s App Permissions</h3>
              <ol>
                <li>Login to SSO Admin Panel</li>
                <li>Navigate to Users list</li>
                <li>Click on a user to view details</li>
                <li>Scroll to &quot;Application Access&quot; section</li>
                <li>See all integrated apps and user&apos;s permission status for each</li>
              </ol>

              <h3>Granting Access</h3>
              <ol>
                <li>In user&apos;s &quot;Application Access&quot; section</li>
                <li>Find app with status &quot;revoked&quot; or &quot;pending&quot;</li>
                <li>Select role: &quot;user&quot; or &quot;admin&quot;</li>
                <li>Click &quot;Grant Access&quot; or &quot;Approve&quot;</li>
                <li>User can now complete OAuth flow</li>
              </ol>

              <h3>Changing Role</h3>
              <ol>
                <li>Find app with status &quot;approved&quot;</li>
                <li>Use role dropdown to change between &quot;user&quot; and &quot;admin&quot;</li>
                <li>Change applies immediately</li>
                <li>Note: Existing tokens still have old role until refresh</li>
              </ol>

              <h3>Revoking Access</h3>
              <ol>
                <li>Find app with status &quot;approved&quot;</li>
                <li>Click &quot;Revoke Access&quot; button</li>
                <li>Confirm in dialog</li>
                <li>User&apos;s permission status set to &quot;revoked&quot;</li>
                <li>Note: Existing access tokens remain valid until expiry (max 1 hour)</li>
              </ol>
            </GdsProse>
          </Stack>

          {/* WHAT: API for programmatic access */}
          {/* WHY: Advanced use case for automation */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>App Permissions API</h2>
              <p>
                SSO provides REST APIs for programmatic permission management. 
                <strong>Requires SSO admin authentication</strong> through the current admin session contract.
              </p>

              <h3>Get User&apos;s Permissions</h3>
            </GdsProse>
            <DocsCodeBlock code={`GET https://sso.doneisbetter.com/api/admin/app-permissions/[userId]
Cookie: admin-session=... or public-session=...

// Response:
{
  userId: "550e8400-e29b-41d4-a716-446655440000",
  apps: [
    {
      clientId: "launchmass-client-id",
      name: "Launchmass",
      description: "Landing page builder",
      role: "admin",
      status: "approved",
      hasRecord: true, // false: the user never had access to this app
      grantedAt: "2025-10-15T14:30:00.000Z",
      grantedBy: "admin-uuid"
    },
    {
      clientId: "messmass-client-id",
      name: "Messmass",
      description: "Messaging platform",
      role: "none",
      status: "pending",
      createdAt: "2025-10-15T16:00:00.000Z"
    }
  ]
}`} />

            <GdsProse>
              <h3>Grant/Approve Access</h3>
            </GdsProse>
            <DocsCodeBlock code={`POST https://sso.doneisbetter.com/api/admin/app-permissions/[userId]
Cookie: admin-session=... or public-session=...
Content-Type: application/json

{
  "clientId": "your-app-client-id",
  "role": "user",  // or "admin"
  "status": "approved"
}

// Response: 200 OK
{
  "userId": "550e8400-e29b-41d4-a716-446655440000",
  "clientId": "your-app-client-id",
  "appName": "Your App",
  "hasAccess": true,
  "status": "approved",
  "role": "user"
}`} />

            <GdsProse>
              <h3>Update Role</h3>
            </GdsProse>
            <DocsCodeBlock code={`PATCH https://sso.doneisbetter.com/api/admin/app-permissions/[userId]
Cookie: admin-session=... or public-session=...
Content-Type: application/json

{
  "clientId": "your-app-client-id",
  "role": "admin"  // Change from "user" to "admin"
}

// Response: 200 OK`} />

            <GdsProse>
              <h3>Revoke Access</h3>
            </GdsProse>
            <DocsCodeBlock code={`DELETE https://sso.doneisbetter.com/api/admin/app-permissions/[userId]
Cookie: admin-session=... or public-session=...
Content-Type: application/json

{
  "clientId": "your-app-client-id"
}

// Response: 200 OK`} />
          </Stack>

          {/* WHAT: Security best practices */}
          {/* WHY: Prevent permission-related vulnerabilities */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Security Considerations</h2>
              <ul>
                <li>
                  <strong>Apps Cannot Grant Self-Access</strong>
                  <p>Only SSO admins can approve app permissions. Apps cannot call permission APIs with their OAuth credentials.</p>
                </li>
                <li>
                  <strong>App Permission Is the Source of Truth</strong>
                  <p>Treat permission APIs as canonical for app access and app role. Do not assume the ID token alone reflects the latest app authorization state.</p>
                </li>
                <li>
                  <strong>Revocation Not Immediate</strong>
                  <p>Revoking access doesn&apos;t invalidate existing tokens. They expire naturally (1 hour). Implement periodic validation for critical operations.</p>
                </li>
                <li>
                  <strong>Validate Role Server-Side</strong>
                  <p>Don&apos;t trust client-side role checks. Always verify role from your backend session before granting admin features.</p>
                </li>
                <li>
                  <strong>Audit Permission Changes</strong>
                  <p>All permission grants/revokes are logged with admin identity and timestamp in SSO database.</p>
                </li>
              </ul>
            </GdsProse>
          </Stack>

          {/* WHAT: Related documentation links */}
          {/* WHY: Guide users to complementary docs */}
          <Stack gap="stack-gap">
            <GdsProse>
              <h2>Related Documentation</h2>
              <ul>
                <li><Link href="/docs/admin-approval">Admin Approval Process</Link> - How SSO admins manage access</li>
                <li><Link href="/docs/authentication">Authentication Guide</Link> - OAuth 2.0 flow details</li>
                <li><Link href="/docs/quickstart">Quick Start Guide</Link> - Integration tutorial</li>
                <li><Link href="/docs/api">API Reference</Link> - Complete endpoint documentation</li>
              </ul>
            </GdsProse>
          </Stack>
        
      </Stack>
      </DocsPageShell>
    </PublicShell>
  );
}
