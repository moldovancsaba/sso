import { useState } from 'react'
import Link from 'next/link'
import {
  Anchor,
  AuthShell,
  BodyText,
  Button,
  GdsIcon,
  GdsProse,
  InlineAlert,
  Stack,
  TextInput,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [success, setSuccess] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()

    if (!email.trim()) {
      setMessage('Please enter your email address')
      return
    }

    setLoading(true)
    setMessage('')
    setSuccess(false)

    try {
      const res = await fetch('/api/public/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })

      const data = await res.json()

      if (res.ok) {
        setSuccess(true)
        setMessage(data.message || 'Check your email for your new password')
        setEmail('')
      } else {
        setMessage(data.error || 'An error occurred. Please try again.')
      }
    } catch {
      setMessage('An error occurred. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      brand={
        <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
          <GdsIcon name="Key" size="2xl" />
        </ThemeIcon>
      }
      description="No worries. Enter your email and we will send a replacement password if the account exists."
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
            <Button fullWidth loading={loading} type="submit" size="md">
              Reset Password
            </Button>
          </Stack>
        </form>
      ) : (
        <InlineAlert message="If an account exists with this email, you will receive a new password shortly." severity="success" title="Check your email" />
      )}

      {message && !success ? (
        <InlineAlert message={message} severity="warning" title="Unable to send reset" />
      ) : null}

      <InlineAlert
        severity="neutral"
        title="What happens next"
        message={
        <GdsProse size="sm"><ul>
          <li>We email a secure, auto-generated password.</li>
          <li>Use it to sign in immediately.</li>
          <li>Change it after login to something memorable.</li>
          <li>Keep the replacement password private.</li>
        </ul></GdsProse>
        }
      />

      <Stack align="center" gap="var(--gds-space-2xs)">
        <BodyText>
          Remember your password?{' '}
          <Anchor component={Link} href="/login">
            Sign in
          </Anchor>
        </BodyText>
        <Button component={Link} href="/" size="md" variant="subtle">
          Back to home
        </Button>
      </Stack>
    </Stack>
    </AuthShell>
  )
}
