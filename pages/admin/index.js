import { useEffect, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { AuthShell, Button, GdsIcon, InlineAlert, Stack, StateBlock, ThemeIcon } from '@sovereignsquad/gds-core/server'
import { loginErrorMessage } from '../../lib/loginErrors.mjs'
import { ADMIN_CLIENT_ID, encodeAdminLoginState, sanitizeAdminRedirectPath, startAdminPkce } from '../../lib/adminAuthFlow.js'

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
  const [startFailed, setStartFailed] = useState(false)
  const problem = linkError || (startFailed
    ? 'This browser does not let us keep the sign-in. Allow site data for this page, or use another browser, then try again.'
    : null)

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
      client_id: ADMIN_CLIENT_ID,
      redirect_uri: `${window.location.origin}/admin/callback`,
      scope: 'openid profile email',
      state: encodeAdminLoginState({ redirectPath }),
    })
    // WHAT: A renewed sign-in asks for the sign-in form even though a session exists.
    // WHY: Otherwise the old session answers for itself. The login page drops the value after the
    //      sign-in, so it is asked once.
    if (reauthRequired) params.set('prompt', 'login')
    
    // WHAT: Redirect to OAuth authorize endpoint
    // WHY: This will check if user is logged in, has permission, and redirect back
    let cancelled = false
    startAdminPkce().then((challenge) => {
      if (cancelled) return
      params.set('code_challenge', challenge)
      params.set('code_challenge_method', 'S256')
      window.location.href = `/api/oauth/authorize?${params.toString()}`
    }).catch(() => {
      if (!cancelled) setStartFailed(true)
    })
    return () => { cancelled = true }
  }, [router.isReady, router.query.redirect, linkError, reauthRequired])

  // WHAT: Show loading while redirecting to OAuth
  return (
    <>
    <Head>
      <title>Sign in - SSO Admin</title>
    </Head>
    <AuthShell
      brand={
        <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
          <GdsIcon name="Lock" size="2xl" />
        </ThemeIcon>
      }
      description={
        problem
          ? 'Sign in to continue to the admin dashboard.'
          : reauthRequired
          ? 'Please sign in again. You will then come back to the same page.'
          : 'Opening the sign-in page.'
      }
      title="SSO Admin"
    >
    {problem ? (
      <Stack gap="md">
        <InlineAlert severity="error" title={problem} />
        <Button component="a" fullWidth href="/admin" size="md">
          {linkError ? 'Continue to admin sign-in' : 'Try again'}
        </Button>
      </Stack>
    ) : (
      <StateBlock compact title={reauthRequired ? 'Opening the sign-in page...' : 'Preparing sign-in...'} variant="loading" />
    )}
    </AuthShell>
    </>
  )
}
