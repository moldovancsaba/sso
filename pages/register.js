/**
 * Public User Registration Page
 *
 * WHY: Provides a self-service registration interface for public users to create accounts
 * WHAT: Mantine-based registration form for email, password, confirm password, and name
 * HOW: Calls POST /api/public/register. The person goes on with the link that is e-mailed, which
 *      also brings them back to the app they came from.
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
  InlineAlert,
  PasswordInput,
  Stack,
  TextInput,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'
import { withContinuation } from '../lib/oauthContinuation.mjs'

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
  const [sent, setSent] = useState(false)
  const sentRef = useRef(null)

  useEffect(() => {
    if (sent) sentRef.current?.focus()
  }, [sent])

  const handleChange = (field) => (event) => {
    const value = event.currentTarget.value
    setFormData((prev) => ({ ...prev, [field]: value }))
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: '' }))
    }
    setServerError('')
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

    try {
      const res = await fetch('/api/public/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email.toLowerCase().trim(),
          password: formData.password,
          name: formData.name.trim(),
          // The link opens in the mail program, so it has to carry the app the person came from.
          oauth_request: oauthRequest || undefined,
          redirect: redirect || undefined,
        }),
      })

      const data = await res.json()

      if (res.ok) {
        setSent(true)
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

  const continuation = { oauthRequest, redirect }
  const loginHref = withContinuation('/login', continuation)

  return (
    <>
      <Head>
        <title>Create account - DoneIsBetter SSO</title>
        <meta name="description" content="Create your SSO account" />
      </Head>

      <AuthShell
        brand={(
          <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
            <GdsIcon name="Register" size="2xl" />
          </ThemeIcon>
        )}
        description="One account for every app that uses this sign-in."
        intent="sign-up"
        title="Create Account"
      >
      <Stack gap="lg">
        {serverError ? (
          <InlineAlert message={serverError} severity="error" title="Your account was not created" />
        ) : null}

        {sent ? (
          <>
            <InlineAlert
              focusable
              message={`We sent an e-mail to ${formData.email.trim()}. Open the link in it to go on.`}
              ref={sentRef}
              severity="success"
              title="Check your e-mail"
            />
            <BodyText>Nothing there after a few minutes? Look in the spam folder, or try again.</BodyText>
            <Button fullWidth onClick={() => setSent(false)} size="md" variant="default">
              Use another address or try again
            </Button>
          </>
        ) : (
        <form method="post" onSubmit={handleSubmit}>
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
        )}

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
