import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import SiteFooter from '../../lib/SiteFooter.js'
import { PublicShell } from '@sovereignsquad/gds-core/server'
import {
  BodyText,
  Button,
  InlineAlert,
  PublicFlowShell,
  Stack,
} from '@sovereignsquad/gds-core/client'
import StandaloneLink from '../../lib/StandaloneLink.js'

export default function VerifyErasureRequestPage() {
  const [status, setStatus] = useState('loading')
  const [confirmationCode, setConfirmationCode] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || ''
    window.history.replaceState(null, '', window.location.pathname)
    if (!token) {
      setStatus('error')
      setError('This link is not complete or has expired. Ask for a new one.')
      return () => { active = false }
    }
    fetch('/api/public/privacy/confirm-erasure-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      cache: 'no-store',
    }).then(async (response) => {
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error('verification_failed')
      if (!active) return
      setConfirmationCode(result.confirmation_code || '')
      setStatus('complete')
    }).catch(() => {
      if (!active) return
      setStatus('error')
      setError('This link has expired or was already used. Ask for a new one.')
    })
    return () => { active = false }
  }, [])

  const stage = {
    id: 'verify-erasure-request',
    title: status === 'complete' ? 'Request confirmed' : 'Confirm your deletion request',
    description: 'We check the link from your e-mail.',
    status: status === 'loading' ? 'loading' : status === 'error' ? 'error' : 'complete',
    body: status === 'complete' ? (
      <Stack gap="md">
        <InlineAlert
          title="Email verified"
          message="We have your request. A person will check it. Nothing has been deleted yet."
          severity="success"
        />
        <BodyText>Confirmation code: <strong>{confirmationCode}</strong></BodyText>
        <Button component={Link} href={`/data-deletion?confirmation_code=${confirmationCode}`} size="md" variant="default">See how far it is</Button>
        <BodyText>Keep this code. With it you can see how far your request is.</BodyText>
      </Stack>
    ) : status === 'error' ? (
      <Stack gap="md">
        <InlineAlert title="The link did not work" message={error} severity="error" />
        <Button component={Link} href="/data-deletion" size="md">Ask for a new link</Button>
      </Stack>
    ) : <BodyText>Verifying the link…</BodyText>,
  }

  return (
    <>
    <Head>
      <title>Confirm your deletion request - DoneIsBetter SSO</title>
    </Head>
    <PublicShell
      brand={<StandaloneLink component={Link} href="/" fw="var(--gds-weight-bold)" td="none">DoneIsBetter SSO</StandaloneLink>}
      compact
      footer={<SiteFooter />}
      maxContentWidth="md"
    >
      <PublicFlowShell eyebrow="Privacy" stage={stage} />
    </PublicShell>
    </>
  )
}
