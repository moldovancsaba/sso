/**
 * Public User Login Page
 * 
 * WHY: Provides a login interface for public users to access their accounts
 * WHAT: Beautiful form with email and password fields, link to registration
 * HOW: Calls POST /api/public/login, handles authentication, sets session cookie, redirects.
 *      The app a person came from (oauth_request or redirect) goes with every way on from here.
 */

import { useState, useEffect, useRef } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import {
  Anchor,
  AuthShell,
  BodyText,
  Button,
  GdsIcon,
  Group,
  InlineAlert,
  LabelText,
  Modal,
  PasswordInput,
  ProviderIdentityButtonGroup,
  SectionPanel,
  Stack,
  TextInput,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'
import { GdsOneTimeCodeInput } from '@sovereignsquad/gds-core/client'
import { loginErrorMessage } from '../lib/loginErrors.mjs'
import { ACCOUNT_DISABLED_MESSAGE } from '../lib/userStatus.mjs'
import { navigateToCheckedRedirect } from '../lib/clientRedirect.js'
import { authorizeUrlFrom, withContinuation } from '../lib/oauthContinuation.mjs'

const UNEXPECTED = 'Something went wrong. Please try again.'

// WHAT: Make page server-rendered to ensure query params are available immediately
// WHY: useRouter().query can be empty on first render, causing OAuth params to be lost
// HOW: Extract query params in getServerSideProps and pass as props
export async function getServerSideProps(context) {
  const { redirect, oauth_request, error } = context.query
  
  return {
    props: {
      // WHAT: Social sign-in redirects a disabled account here with ?error=account_disabled
      //       (the same plain message as the API 403).
      initialError: loginErrorMessage(error),
      // Signing in again for the admin pages is a normal step, not a fault.
      initialErrorSeverity: error === 'admin_sign_in_again' ? 'info' : 'error',
      initialRedirect: redirect || null,
      initialOAuthRequest: oauth_request || null,
      googleEnabled: Boolean((process.env.SSO_GOOGLE_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID) && (process.env.SSO_GOOGLE_CLIENT_SECRET ?? process.env.GOOGLE_CLIENT_SECRET)),
      facebookEnabled: Boolean((process.env.SSO_FACEBOOK_APP_ID ?? process.env.FACEBOOK_APP_ID) && (process.env.SSO_FACEBOOK_APP_SECRET ?? process.env.FACEBOOK_APP_SECRET)),
    },
  }
}

export default function LoginPage({
  initialError,
  initialErrorSeverity,
  initialRedirect,
  initialOAuthRequest,
  googleEnabled,
  facebookEnabled,
}) {
  const router = useRouter()
  // WHAT: Use props as primary source, fallback to router.query
  // WHY: Props from getServerSideProps are reliable, router.query can be empty initially
  const redirect = initialRedirect || router.query.redirect
  const oauth_request = initialOAuthRequest || router.query.oauth_request
  const [formData, setFormData] = useState({
    email: '',
    password: ''
  })
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const [serverError, setServerError] = useState(initialError || '')
  const serverErrorRef = useRef(null)
  const [magicLinkSent, setMagicLinkSent] = useState(false)
  // The person gave the right password, but the address is not confirmed yet.
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [confirmationSent, setConfirmationSent] = useState(false)
  const [magicLinkLoading, setMagicLinkLoading] = useState(false)
  const [pinRequired, setPinRequired] = useState(false)
  const [pin, setPin] = useState('')
  const [pinLoading, setPinLoading] = useState(false)
  const [pinError, setPinError] = useState('')
  const [pinNotice, setPinNotice] = useState('')
  const [resendingPin, setResendingPin] = useState(false)
  const [loginSuccess, setLoginSuccess] = useState(false)

  const subtitle = redirect ? (() => {
    try {
      return `Logging in to access ${new URL(decodeURIComponent(redirect)).hostname}`
    } catch {
      return 'Sign in to your account'
    }
  })() : 'Sign in to your account'
  
  const continuation = { oauthRequest: oauth_request, redirect }

  // WHAT: Move focus to a newly shown error so screen readers announce it and keyboard
  //       users land on it (for example the disabled-account message).
  useEffect(() => {
    if (serverError && serverErrorRef.current) {
      serverErrorRef.current.focus()
    }
  }, [serverError])

  // WHAT: Where a finished sign-in goes: back to the app, or to the account page.
  const continueAfterSignIn = async () => {
    const authorizeUrl = authorizeUrlFrom(oauth_request)
    if (authorizeUrl) {
      window.location.href = authorizeUrl
      return
    }
    setLoginSuccess(true)
    if (redirect) {
      // The server decides where the redirect parameter may lead (lib/clientRedirect.js).
      await navigateToCheckedRedirect(String(redirect), { surface: 'login' })
      return
    }
    window.location.href = '/account'
  }

  const closePin = () => {
    setPinRequired(false)
    setPin('')
    setPinError('')
    setPinNotice('')
  }

  // Handle input changes
  const handleChange = (e) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
    // Clear error for this field when user starts typing
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: '' }))
    }
    setServerError('')
    setUnconfirmed(false)
  }

  // Client-side validation
  // WHY: Provide immediate feedback before sending request to server
  const validate = () => {
    const newErrors = {}

    // Email validation
    if (!formData.email) {
      newErrors.email = 'Email is required'
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      newErrors.email = 'Please enter a valid email address'
    }

    // Password validation
    if (!formData.password) {
      newErrors.password = 'Password is required'
    }

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  // Handle magic link request
  const handleMagicLink = async () => {
    // Validate email only
    if (!formData.email) {
      setErrors({ email: 'Email is required for magic link' })
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      setErrors({ email: 'Please enter a valid email address' })
      return
    }

    setMagicLinkLoading(true)
    setServerError('')
    setMagicLinkSent(false)

    try {
      const res = await fetch('/api/public/request-magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          // The link opens in the mail program, so it has to carry the app the person came from.
          redirect_uri: authorizeUrlFrom(oauth_request) || redirect || undefined,
        })
      })

      const data = await res.json()

      if (res.ok) {
        setMagicLinkSent(true)
        setFormData({ email: '', password: '' })
      } else {
        setServerError(data.message || UNEXPECTED)
      }
    } catch (err) {
      console.error('[Login] Magic link error:', err)
      setServerError(UNEXPECTED)
    } finally {
      setMagicLinkLoading(false)
    }
  }

  // Ask for a new link that confirms the e-mail address
  const handleSendConfirmation = async () => {
    setMagicLinkLoading(true)
    try {
      const res = await fetch('/api/public/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          oauth_request: oauth_request || undefined,
          redirect: redirect || undefined,
        }),
      })
      const data = await res.json()
      if (res.ok) {
        setServerError('')
        setUnconfirmed(false)
        setConfirmationSent(true)
      } else {
        setServerError(data.message || UNEXPECTED)
      }
    } catch {
      setServerError(UNEXPECTED)
    } finally {
      setMagicLinkLoading(false)
    }
  }

  // Ask for a new PIN
  const handleResendPin = async () => {
    setResendingPin(true)
    setPinError('')
    setPinNotice('')

    try {
      const res = await fetch('/api/public/resend-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          password: formData.password
        })
      })
      const data = await res.json()

      if (res.ok) {
        setPin('')
        setPinNotice('We sent you a new code. Only the newest code works.')
      } else {
        setPinError(data.message || UNEXPECTED)
      }
    } catch (err) {
      console.error('[Login] PIN resend error:', err)
      setPinError(UNEXPECTED)
    } finally {
      setResendingPin(false)
    }
  }

  // Handle PIN verification
  const handlePinVerify = async () => {
    setPinLoading(true)
    setPinError('')
    setPinNotice('')

    try {
      const res = await fetch('/api/public/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          pin: pin.trim(),
        })
      })
      const data = await res.json()

      if (res.ok && data.success) {
        closePin()
        setLoading(true)
        await continueAfterSignIn()
      } else if (data.error === 'account_disabled') {
        setPinError(ACCOUNT_DISABLED_MESSAGE)
      } else {
        setPin('')
        setPinError(data.message || UNEXPECTED)
      }
    } catch (err) {
      console.error('[Login] PIN verification error:', err)
      setPinError(UNEXPECTED)
    } finally {
      setPinLoading(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!validate()) return

    setLoading(true)
    setServerError('')
    setUnconfirmed(false)
    setMagicLinkSent(false)
    setConfirmationSent(false)

    try {
      const res = await fetch('/api/public/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          password: formData.password
        })
      })
      const data = await res.json()

      if (res.ok && data.requiresPin) {
        setPinRequired(true)
        setLoading(false)
      } else if (res.ok) {
        // The button keeps turning until the next page is there.
        await continueAfterSignIn()
      } else {
        setServerError(
          data.error === 'account_disabled'
            ? ACCOUNT_DISABLED_MESSAGE
            : data.message || data.error || UNEXPECTED
        )
        setUnconfirmed(data.error === 'email_not_verified')
        setLoading(false)
      }
    } catch (err) {
      console.error('[Login] Login error:', err)
      setServerError(UNEXPECTED)
      setLoading(false)
    }
  }

  const handleSocialLogin = (provider) => {
    const basePath = provider === 'facebook' ? '/api/auth/facebook/login' : '/api/auth/google/login'
    window.location.href = withContinuation(basePath, { oauthRequest: oauth_request })
  }

  return (
    <>
      <Head>
        <title>Sign in - DoneIsBetter SSO</title>
        <meta name="description" content="Sign in to your SSO account" />
      </Head>

      <AuthShell
        brand={
          <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
            <GdsIcon name="Lock" size="2xl" />
          </ThemeIcon>
        }
        description={subtitle}
        title="Welcome Back"
      >
      <Stack gap="lg">
        {loginSuccess && (
          <InlineAlert message="Redirecting now." severity="success" title="Login successful." />
        )}

        {magicLinkSent && !loginSuccess && (
          <InlineAlert severity="success" title="Magic link sent. Check your email and follow the sign-in link." />
        )}

        {confirmationSent && (
          <InlineAlert message="Open the link in it to confirm your address and sign in." severity="success" title="Check your e-mail" />
        )}

        {serverError && (
          <InlineAlert
            action={unconfirmed ? (
              <Button loading={magicLinkLoading} onClick={handleSendConfirmation} size="md">Send a new link</Button>
            ) : undefined}
            focusable
            ref={serverErrorRef}
            severity={serverError === initialError ? initialErrorSeverity : 'error'}
            title={serverError}
          />
        )}

        <Stack gap="md">
          <form method="post" onSubmit={handleSubmit} noValidate>
            <Stack gap="md">
              <TextInput
                label="Email address"
                name="email"
                type="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="Enter your email"
                disabled={loading}
                autoComplete="email"
                error={errors.email || null}
                size="md"
              />

              <PasswordInput
                label="Password"
                name="password"
                value={formData.password}
                onChange={handleChange}
                placeholder="Enter your password"
                disabled={loading}
                autoComplete="current-password"
                error={errors.password || null}
                size="md"
              />

              <Button fullWidth size="md" type="submit" loading={loading}>
                Sign In
              </Button>
            </Stack>
          </form>

          <BodyText ta="center">or</BodyText>

          <Button
            fullWidth
            size="md"
            variant="default"
            onClick={handleMagicLink}
            loading={magicLinkLoading}
            leftSection={<GdsIcon name="Link" size="md" />}
            disabled={loading}
          >
            Login with Magic Link
          </Button>

          <ProviderIdentityButtonGroup
            providers={[
              facebookEnabled ? {
                provider: 'facebook',
                onClick: () => handleSocialLogin('facebook'),
                disabled: loading,
              } : null,
              googleEnabled ? {
                provider: 'google',
                onClick: () => handleSocialLogin('google'),
                disabled: loading,
              } : null,
            ].filter(Boolean)}
          />

          <Button component={Link} href={withContinuation('/forgot-password', continuation)} size="md" variant="subtle">
            Forgot password?
          </Button>
        </Stack>

        <BodyText ta="center">
          Don&apos;t have an account?{' '}
          <Anchor component={Link} href={withContinuation('/register', continuation)}>
            Create one
          </Anchor>
        </BodyText>

        <Button component={Link} href="/" size="md" variant="subtle">
          Back to home
        </Button>
      </Stack>

      <Modal
        opened={pinRequired}
        onClose={closePin}
        title="Enter your code"
        centered
        closeOnEscape={!pinLoading}
        closeOnClickOutside={!pinLoading}
        withCloseButton={!pinLoading}
        radius="lg"
      >
        <Stack gap="md">
          <BodyText>
            To make sure it is you, we sent a 6-digit code to:
          </BodyText>

          <SectionPanel>
            <LabelText component="p" ta="center"><code>{formData.email.toLowerCase().trim()}</code></LabelText>
          </SectionPanel>

          <BodyText>
            The code works for 5 minutes.
          </BodyText>

          {pinNotice && (
            <InlineAlert severity="success" title={pinNotice} />
          )}

          {pinError && (
            <InlineAlert severity="error" title={pinError} />
          )}

          <form onSubmit={(event) => { event.preventDefault(); if (pin.length === 6) handlePinVerify() }}>
            <GdsOneTimeCodeInput
              label="Code"
              value={pin}
              onChange={(value) => { setPin(value); setPinError('') }}
              disabled={pinLoading}
              error={Boolean(pinError)}
              autoFocus
            />
          </form>

          <Button fullWidth onClick={handlePinVerify} loading={pinLoading} disabled={pin.length !== 6} size="md">
            Sign In
          </Button>

          <Button
            fullWidth
            size="md"
            variant="default"
            onClick={closePin}
            disabled={pinLoading}
          >
            Cancel
          </Button>

          <Group justify="center">
            <Button
              size="md"
              variant="subtle"
              onClick={handleResendPin}
              loading={resendingPin}
              disabled={pinLoading}
            >
              Send a new code
            </Button>
          </Group>
        </Stack>
      </Modal>
      </AuthShell>
    </>
  )
}
