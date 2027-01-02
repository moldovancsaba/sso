import { useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { AuthShell, Button, GdsIcon, InlineAlert, Stack, StateBlock, ThemeIcon } from '@sovereignsquad/gds-core/server'
import {
  buildAdminLoginUrl, decodeAdminLoginState, logoutAdmin, sanitizeAdminRedirectPath, takeAdminCodeVerifier,
} from '../../lib/adminAuthFlow.js'
import { adminSignInProblem } from '../../lib/adminSignInErrors.mjs'

/**
 * Admin OAuth Callback
 * 
 * WHAT: Handles OAuth authorization code callback for admin dashboard
 * WHY: Complete the OAuth flow after user authorizes admin access
 * HOW: Exchange code for token, create public session, redirect to dashboard
 * 
 * CRITICAL: This creates a public session cookie so the homepage
 * can check admin status and show the SSO Admin button.
 */

export default function AdminCallbackPage() {
  const router = useRouter()
  const [problem, setProblem] = useState(null)
  const [signingOut, setSigningOut] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    const { code, error: oauthError, error_description, state } = router.query

    if (oauthError) {
      console.error('[Admin Callback] Sign-in refused:', oauthError, error_description)
      setProblem(adminSignInProblem(Array.isArray(oauthError) ? oauthError[0] : oauthError))
      return
    }

    if (!code) {
      // Still loading query params
      return
    }

    // WHAT: A code and its verifier work once, and this effect can run again.
    if (started.current) return
    started.current = true

    const decodedState = decodeAdminLoginState(Array.isArray(state) ? state[0] : state)
    const redirectPath = sanitizeAdminRedirectPath(decodedState?.redirectPath)
    const codeVerifier = takeAdminCodeVerifier()
    if (!codeVerifier) {
      // WHAT: The sign-in began in another tab (an e-mailed link), or this page was reloaded.
      // WHY: Beginning again here finishes by itself, because the person is signed in by now.
      window.location.replace(buildAdminLoginUrl(redirectPath))
      return
    }

    // WHAT: Exchange authorization code for session
    // WHY: Need to create public session cookie for homepage integration
    // HOW: Call our backend endpoint that handles token exchange + session creation
    async function completeLogin() {
      try {
        const response = await fetch('/api/admin/complete-oauth-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            // WHAT: The redirect_uri this flow authorized with (see pages/admin/index.js).
            // WHY: The server validates it against the value bound to the code instead of
            //      guessing the deployment's own origin.
            redirect_uri: `${window.location.origin}/admin/callback`,
            code_verifier: codeVerifier,
          }),
          credentials: 'include', // Important: include cookies
        })

        if (!response.ok) {
          const data = await response.json().catch(() => ({ error: 'Unknown error' }))
          console.error('[Admin Callback] Error response:', data)
          setProblem(adminSignInProblem(data.error, response.status))
          return
        }

        router.push(redirectPath)
      } catch (err) {
        console.error('[Admin Callback] Exception:', err)
        setProblem(adminSignInProblem())
      }
    }

    completeLogin()
  }, [router.query, router])

  // WHAT: Sign out first, then open the admin sign-in.
  // WHY: The session of the refused account would otherwise answer again with the same refusal.
  async function signInWithAnotherAccount() {
    setSigningOut(true)
    try {
      await logoutAdmin()
    } catch (err) {
      console.error('[Admin Callback] Logout failed:', err)
      setProblem((current) => ({ ...current, text: 'We could not sign you out. Please try again.' }))
      setSigningOut(false)
    }
  }

  if (problem) {
    return (
      <>
      <Head>
        <title>Sign-in problem - SSO Admin</title>
      </Head>
      <AuthShell
        brand={
          <ThemeIcon color="red" radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
            <GdsIcon name="Danger" size="2xl" />
          </ThemeIcon>
        }
        title={problem.noAccess ? 'No admin access' : 'Sign-in did not finish'}
      >
      <Stack gap="md">
        <InlineAlert severity="error" title={problem.text} />
        {problem.noAccess ? null : (
          <Button component="a" fullWidth href="/admin" size="md">
            Try again
          </Button>
        )}
        <Button
          fullWidth
          loading={signingOut}
          onClick={() => void signInWithAnotherAccount()}
          size="md"
          variant={problem.noAccess ? 'filled' : 'default'}
        >
          Sign in with another account
        </Button>
        <Button component={Link} fullWidth href="/" size="md" variant="subtle">
          Back to the home page
        </Button>
      </Stack>
      </AuthShell>
      </>
    )
  }

  return (
    <>
    <Head>
      <title>Signing in - SSO Admin</title>
    </Head>
    <AuthShell
      brand={
        <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
          <GdsIcon name="Lock" size="2xl" />
        </ThemeIcon>
      }
      description="Opening your admin pages."
      title="SSO Admin"
    >
    <StateBlock compact title="Signing in..." variant="loading" />
    </AuthShell>
    </>
  )
}
