import { useState } from 'react'
import Link from 'next/link'
import {
  Anchor,
  Box,
  Button,
  List,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
} from '@mantine/core'
import { AuthShell, InlineAlert } from '@sovereignsquad/gds-core/server'
import { IconCheck, IconKey, IconMail } from '@tabler/icons-react'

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
    <Box maw={520} mx="auto">
      <AuthShell
        brand={
          <ThemeIcon radius="xl" size={56} variant="light">
            <IconKey size={28} stroke={1.8} />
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
                leftSection={<IconMail size={16} stroke={1.8} />}
                onChange={(event) => setEmail(event.currentTarget.value)}
                placeholder="you@example.com"
                type="email"
                value={email}
              />
              <Button fullWidth loading={loading} type="submit">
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
          <List
            spacing="xs"
            icon={
              <ThemeIcon radius="xl" size={18} variant="light">
                <IconCheck size={12} stroke={2} />
              </ThemeIcon>
            }
          >
            <List.Item>We email a secure, auto-generated password.</List.Item>
            <List.Item>Use it to sign in immediately.</List.Item>
            <List.Item>Change it after login to something memorable.</List.Item>
            <List.Item>Keep the replacement password private.</List.Item>
          </List>
          }
        />

        <Stack align="center" gap={4}>
          <Text c="dimmed" size="sm">
            Remember your password?{' '}
            <Anchor component={Link} href="/login" fw={600}>
              Sign in
            </Anchor>
          </Text>
          <Anchor component={Link} href="/" size="sm">
            Back to home
          </Anchor>
        </Stack>
      </Stack>
      </AuthShell>
    </Box>
  )
}
