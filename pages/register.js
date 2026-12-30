/**
 * Public User Registration Page
 *
 * WHY: Provides a self-service registration interface for public users to create accounts
 * WHAT: Mantine-based registration form for email, password, confirm password, and name
 * HOW: Calls POST /api/public/register, handles validation, sets session cookie, redirects
 */

import { useEffect, useRef, useState } from 'react'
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
  PasswordInput,
  Stack,
  TextInput,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'
import { navigateToCheckedRedirect } from '../lib/clientRedirect.js'

export async function getServerSideProps(context) {
  const { redirect, oauth_request } = context.query

  return {
    props: {
      initialRedirect: redirect || null,
      initialOAuthRequest: oauth_request || null,
    },
  }
}

export default function RegisterPage({ initialRedirect, initialOAuthRequest }) {
  const router = useRouter()
  const redirect = initialRedirect || router.query.redirect
  const oauthRequest = initialOAuthRequest || router.query.oauth_request
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    name: '',
  })
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const [serverError, setServerError] = useState('')
  // WHAT: The generic "account already exists" answer (409) from the register API.
  // WHY: Registration never changes an existing account; the user signs in, or sets a
  //      password through the e-mailed reset link (security-embargo issue 1).
  const [accountExists, setAccountExists] = useState(false)
  const accountExistsRef = useRef(null)

  useEffect(() => {
    if (accountExists && accountExistsRef.current) {
      accountExistsRef.current.focus()
    }
  }, [accountExists])

  const handleChange = (field) => (event) => {
    const value = event.currentTarget.value
    setFormData((prev) => ({ ...prev, [field]: value }))
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: '' }))
    }
    setServerError('')
    setAccountExists(false)
  }

  const validate = () => {
    const nextErrors = {}

    if (!formData.email) {
      nextErrors.email = 'Email is required'
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      nextErrors.email = 'Please enter a valid email address'
    }

    if (!formData.name) {
      nextErrors.name = 'Name is required'
    } else if (formData.name.trim().length < 2) {
      nextErrors.name = 'Name must be at least 2 characters'
    }

    if (!formData.password) {
      nextErrors.password = 'Password is required'
    } else if (formData.password.length < 8) {
      nextErrors.password = 'Password must be at least 8 characters'
    }

    if (!formData.confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your password'
    } else if (formData.password !== formData.confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match'
    }

    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async (event) => {
    event.preventDefault()

    if (!validate()) {
      return
    }

    setLoading(true)
    setServerError('')
    setAccountExists(false)

    try {
      const res = await fetch('/api/public/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          password: formData.password,
          name: formData.name.trim(),
        }),
      })

      const data = await res.json()

      if (res.ok) {
        if (oauthRequest) {
          try {
            const base64 = oauthRequest.replace(/-/g, '+').replace(/_/g, '/')
            const decoded = JSON.parse(decodeURIComponent(escape(atob(base64))))
            const params = new URLSearchParams({
              response_type: decoded.response_type,
              client_id: decoded.client_id,
              redirect_uri: decoded.redirect_uri,
              scope: decoded.scope,
              state: decoded.state,
            })

            if (decoded.code_challenge) {
              params.set('code_challenge', decoded.code_challenge)
              params.set('code_challenge_method', decoded.code_challenge_method || 'S256')
            }

            window.location.href = `/api/oauth/authorize?${params.toString()}`
            return
          } catch (err) {
            console.error('[Register] Failed to decode oauth_request:', err)
          }
        }

        if (redirect) {
          await navigateToCheckedRedirect(String(redirect), { surface: 'register' })
        } else {
          window.location.href = '/account'
        }
      } else if (res.status === 409) {
        setAccountExists(true)
      } else if (res.status === 429) {
        setServerError('Too many attempts. Try again in a few minutes.')
      } else {
        setServerError(data.message || 'Registration failed. Please try again.')
      }
    } catch (err) {
      console.error('[Register] Registration error:', err)
      setServerError('An unexpected error occurred. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const loginHref = oauthRequest
    ? `/login?oauth_request=${encodeURIComponent(oauthRequest)}`
    : redirect
      ? `/login?redirect=${encodeURIComponent(redirect)}`
      : '/login'

  return (
    <>
      <Head>
        <title>Register - SSO Service</title>
        <meta name="description" content="Create your SSO account" />
      </Head>

      <AuthShell
        brand={(
          <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
            <GdsIcon name="Register" size="2xl" />
          </ThemeIcon>
        )}
        description="Create your account to continue into the SSO service."
        title="Create Account"
      >
      <Stack gap="lg">
        {serverError ? (
          <InlineAlert message={serverError} severity="error" title="Registration failed" />
        ) : null}

        {accountExists ? (
          <InlineAlert
            action={(
              <Group gap="inline-gap">
                <Button component={Link} href={loginHref} size="md">Sign in</Button>
                <Button component={Link} href="/forgot-password" size="md" variant="default">Forgot password</Button>
              </Group>
            )}
            focusable
            message="An account with this e-mail already exists. Sign in, or use Forgot password to set a password."
            ref={accountExistsRef}
            severity="error"
            title="This account already exists"
          />
        ) : null}

        <form onSubmit={handleSubmit}>
          <Stack gap="md">
            <TextInput
              autoComplete="name"
              disabled={loading}
              error={errors.name}
              label="Full name"
              leftSection={<GdsIcon name="Profile" size="sm" />}
              onChange={handleChange('name')}
              placeholder="Enter your full name"
              size="md"
              value={formData.name}
            />
            <TextInput
              autoComplete="email"
              disabled={loading}
              error={errors.email}
              label="Email address"
              leftSection={<GdsIcon name="Mail" size="sm" />}
              onChange={handleChange('email')}
              placeholder="Enter your email"
              size="md"
              type="email"
              value={formData.email}
            />
            <PasswordInput
              autoComplete="new-password"
              disabled={loading}
              error={errors.password}
              label="Password"
              onChange={handleChange('password')}
              placeholder="Create a strong password"
              size="md"
              value={formData.password}
            />
            <PasswordInput
              autoComplete="new-password"
              disabled={loading}
              error={errors.confirmPassword}
              label="Confirm password"
              onChange={handleChange('confirmPassword')}
              placeholder="Re-enter your password"
              size="md"
              value={formData.confirmPassword}
            />
            <Button fullWidth loading={loading} type="submit" size="md">
              Create Account
            </Button>
          </Stack>
        </form>

        <Stack align="center" gap="var(--gds-space-2xs)">
          <BodyText>
            Already have an account?{' '}
            <Anchor component={Link} href={loginHref}>
              Sign in
            </Anchor>
          </BodyText>
          <Button component={Link} href="/" size="md" variant="subtle">
            Back to home
          </Button>
        </Stack>
      </Stack>
      </AuthShell>
    </>
  )
}
