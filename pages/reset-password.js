/**
 * Set a new password with the link from the e-mail.
 *
 * WHAT: Opening the page uses nothing up; the link counts as used when the password is saved.
 */
import { useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import {
  AuthShell,
  Button,
  GdsIcon,
  InlineAlert,
  PasswordInput,
  Stack,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'
import { withContinuation } from '../lib/oauthContinuation.mjs'

const UNEXPECTED = 'Something went wrong. Please try again.'

export async function getServerSideProps({ query, res }) {
  // The address holds the one-time token: no other site and no cache may see it.
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  return {
    props: {
      token: typeof query.token === 'string' ? query.token : '',
      oauthRequest: query.oauth_request || null,
      redirect: query.redirect || null,
    },
  }
}

export default function ResetPassword({ token, oauthRequest, redirect }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [state, setState] = useState(token ? 'form' : 'invalid')
  const continuation = { oauthRequest, redirect }

  async function handleSubmit(event) {
    event.preventDefault()
    if (password.length < 8) return setError('The password must be at least 8 characters.')
    if (password !== confirm) return setError('The two passwords are not the same.')

    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/public/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password }),
      })
      const data = await res.json()
      if (res.ok) setState('done')
      else if (data.error === 'invalid_or_expired') setState('invalid')
      else setError(data.message || UNEXPECTED)
    } catch {
      setError(UNEXPECTED)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
    <Head>
      <title>Set a new password - DoneIsBetter SSO</title>
    </Head>
    <AuthShell
      brand={
        <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
          <GdsIcon name="Key" size="2xl" />
        </ThemeIcon>
      }
      description={state === 'form' ? 'Choose a password with at least 8 characters.' : undefined}
      title="Set a new password"
    >
    <Stack gap="lg">
      {state === 'form' ? (
        <form method="post" onSubmit={handleSubmit}>
          <Stack gap="md">
            <PasswordInput
              autoComplete="new-password"
              disabled={loading}
              label="New password"
              onChange={(event) => { setPassword(event.currentTarget.value); setError('') }}
              size="md"
              value={password}
            />
            <PasswordInput
              autoComplete="new-password"
              disabled={loading}
              label="New password again"
              onChange={(event) => { setConfirm(event.currentTarget.value); setError('') }}
              size="md"
              value={confirm}
            />
            {error ? <InlineAlert severity="error" title={error} /> : null}
            <Button fullWidth loading={loading} type="submit" size="md">
              Save the new password
            </Button>
          </Stack>
        </form>
      ) : null}

      {state === 'done' ? (
        <>
          <InlineAlert
            message="You were signed out on every device. Sign in with your new password."
            severity="success"
            title="Your new password is saved"
          />
          <Button component={Link} fullWidth href={withContinuation('/login', continuation)} size="md">
            Sign in
          </Button>
        </>
      ) : null}

      {state === 'invalid' ? (
        <>
          <InlineAlert
            message="A link works once and for 15 minutes. Your password did not change."
            severity="error"
            title="This link has expired or was already used"
          />
          <Button component={Link} fullWidth href={withContinuation('/forgot-password', continuation)} size="md">
            Ask for a new link
          </Button>
        </>
      ) : null}

      <Button component={Link} href="/" size="md" variant="subtle">
        Back to home
      </Button>
    </Stack>
    </AuthShell>
    </>
  )
}
