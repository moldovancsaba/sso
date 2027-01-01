import { useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import {
  Anchor,
  AuthShell,
  BodyText,
  Button,
  GdsIcon,
  InlineAlert,
  Stack,
  TextInput,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'
import { withContinuation } from '../lib/oauthContinuation.mjs'

const UNEXPECTED = 'Something went wrong. Please try again.'

export async function getServerSideProps({ query }) {
  return { props: { oauthRequest: query.oauth_request || null, redirect: query.redirect || null } }
}

export default function ForgotPassword({ oauthRequest, redirect }) {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [success, setSuccess] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()

    if (!email.trim()) {
      setMessage('Please enter your e-mail address.')
      return
    }

    setLoading(true)
    setMessage('')

    try {
      const res = await fetch('/api/public/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          oauth_request: oauthRequest || undefined,
          redirect: redirect || undefined,
        }),
      })
      const data = await res.json()

      if (res.ok) setSuccess(true)
      else setMessage(data.message || UNEXPECTED)
    } catch {
      setMessage(UNEXPECTED)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
    <Head>
      <title>Forgot password - DoneIsBetter SSO</title>
    </Head>
    <AuthShell
      brand={
        <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
          <GdsIcon name="Key" size="2xl" />
        </ThemeIcon>
      }
      description="Enter your e-mail address. We will send you a link to set a new password."
      title="Forgot Password?"
    >
    <Stack gap="lg">
      {!success ? (
        <form onSubmit={handleSubmit}>
          <Stack gap="md">
            <TextInput
              autoComplete="email"
              disabled={loading}
              label="Email address"
              leftSection={<GdsIcon name="Mail" size="sm" />}
              onChange={(event) => setEmail(event.currentTarget.value)}
              placeholder="you@example.com"
              size="md"
              type="email"
              value={email}
            />
            {message ? <InlineAlert severity="error" title={message} /> : null}
            <Button fullWidth loading={loading} type="submit" size="md">
              Send the link
            </Button>
          </Stack>
        </form>
      ) : (
        <>
          <InlineAlert
            message="If there is an account with this e-mail address, you will get a link. It works once and for 15 minutes. Your old password keeps working until you set a new one."
            severity="success"
            title="Check your e-mail"
          />
          <Button fullWidth onClick={() => setSuccess(false)} size="md" variant="default">
            No e-mail? Try again
          </Button>
        </>
      )}

      <Stack align="center" gap="var(--gds-space-2xs)">
        <BodyText>
          Remember your password?{' '}
          <Anchor component={Link} href={withContinuation('/login', { oauthRequest, redirect })}>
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
