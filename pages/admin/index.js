import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { AuthShell, Button, GdsIcon, InlineAlert, Stack, StateBlock, ThemeIcon } from '@sovereignsquad/gds-core/server'
import { loginErrorMessage } from '../../lib/loginErrors.mjs'
import { encodeAdminLoginState, sanitizeAdminRedirectPath } from '../../lib/adminAuthFlow.js'

/**
 * Admin Login Page - OAuth Flow
 * 
 * WHAT: Redirects to SSO OAuth authorization for admin dashboard access
 * WHY: Treat admin like any other OAuth client app - rock solid and consistent
 * HOW: Redirect to /api/oauth/authorize with sso-admin-dashboard client
 */

export default function AdminLoginPage() {
  const router = useRouter()
  const reauthRequired = router.query.reauth === '1'
  // WHAT: A failed admin magic link stops here with its message; the button starts the sign-in.
  const linkError = loginErrorMessage(router.query.error)

  useEffect(() => {
    if (!router.isReady || linkError) {
      return
    }

    // WHAT: Build OAuth authorization URL for SSO Admin Dashboard
    // WHY: Use the same OAuth flow that all other apps use - it WORKS!
    const redirectPath = sanitizeAdminRedirectPath(
      Array.isArray(router.query.redirect) ? router.query.redirect[0] : router.query.redirect
    )
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'sso-admin-dashboard',
      redirect_uri: `${window.location.origin}/admin/callback`,
      scope: 'openid profile email',
      state: encodeAdminLoginState({ redirectPath }),
    })
    
    // WHAT: Redirect to OAuth authorize endpoint
    // WHY: This will check if user is logged in, has permission, and redirect back
    window.location.href = `/api/oauth/authorize?${params.toString()}`
  }, [router.isReady, router.query.redirect, linkError])

  // WHAT: Show loading while redirecting to OAuth
  return (
    <AuthShell
      brand={
        <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
          <GdsIcon name="Lock" size="2xl" />
        </ThemeIcon>
      }
      description={
        linkError
          ? 'Sign in to continue to the admin dashboard.'
          : reauthRequired
          ? 'Recent authentication is required before continuing to the admin dashboard.'
          : 'Redirecting to the admin authorization flow.'
      }
      title="SSO Admin"
    >
    {linkError ? (
      <Stack gap="md">
        <InlineAlert severity="error" title={linkError} />
        <Button component="a" fullWidth href="/admin" size="md">
          Continue to admin sign-in
        </Button>
      </Stack>
    ) : (
      <StateBlock compact title={reauthRequired ? 'Re-authenticating...' : 'Preparing sign-in...'} variant="loading" />
    )}
    </AuthShell>
  )
}
