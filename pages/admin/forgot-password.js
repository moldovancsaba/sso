import { useState } from 'react'
import Link from 'next/link'
import {
  AuthShell,
  BodyText,
  Button,
  GdsProse,
  InlineAlert,
  LabelText,
  SectionPanel,
  Stack,
  TextInput,
} from '@sovereignsquad/gds-core/server'


export async function getServerSideProps() {
  return { props: {} }
}

export default function AdminForgotPassword() {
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
      const res = await fetch('/api/admin/forgot-password', {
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
      description="Request a new admin password for the SSO control plane."
      title="Forgot Password"
    >
    <SectionPanel>
      <Stack component="form" gap="md" onSubmit={handleSubmit}>
        {success ? (
          <InlineAlert severity="success" title={message} />
        ) : null}

        {message && !success ? (
          <InlineAlert severity="error" title={message} />
        ) : null}

        {!success ? (
          <>
            <TextInput
              autoComplete="email"
              disabled={loading}
              label="Email Address"
              onChange={(event) => setEmail(event.currentTarget.value)}
              placeholder="admin or sso@doneisbetter.com"
              size="md"
              type="email"
              value={email}
            />
            <Button loading={loading} type="submit" size="md">
              Send New Password
            </Button>
          </>
        ) : (
          <BodyText>
            If an admin account exists with this email, a replacement password will arrive shortly.
          </BodyText>
        )}

        <Button component={Link} href="/admin" size="md" variant="subtle">
          Back to Login
        </Button>
      </Stack>
    </SectionPanel>

    <SectionPanel>
      <Stack gap="sm">
        <LabelText component="p">Security Note</LabelText>
        <GdsProse size="sm"><ul>
          <li>You&apos;ll receive a new auto-generated password via email.</li>
          <li>Use it to sign in immediately.</li>
          <li>Change it to something memorable after logging in.</li>
          <li>Never share your password with anyone.</li>
        </ul></GdsProse>
      </Stack>
    </SectionPanel>
    </AuthShell>
  )
}
