import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import SiteFooter from '../lib/SiteFooter.js'
import { useRouter } from 'next/router'
import { GdsProse, PublicShell } from '@sovereignsquad/gds-core/server'
import {
  Anchor,
  BodyText,
  Button,
  FormField,
  InlineAlert,
  PublicFlowShell,
  Stack,
  TextInput,
} from '@sovereignsquad/gds-core/client'
import StandaloneLink from '../lib/StandaloneLink.js'

const STATE_TEXT = {
  received: 'We have your request. A person will check it.',
  verification_required: 'We have your request. We first need to check that it is really you.',
  resolving: 'We are looking for your data.',
  awaiting_decision: 'We have your request. A person will check it. Nothing has been deleted yet.',
  deleting: 'Your data is being deleted.',
  partially_failed: 'Most of it is done. Something did not work yet, and we are working on it.',
  completed: 'Your data has been deleted.',
  rejected: 'We did not delete anything. Contact us if you want to know why.',
  retained_exception: 'Your data has been deleted, except for what we must keep by law.',
}

const TARGET_NAMES = {
  sso: 'Your account',
  camera: 'Your photos',
  fanmass: 'What we read from your photos',
  messmass: 'Your photos in reports',
  camera_backup: 'Backup copies of your photos',
}

const TARGET_STATUS_TEXT = {
  pending: 'waiting',
  deleted: 'deleted',
  not_found: 'nothing to delete',
  retryable_failure: 'did not work yet, we will try again',
  permanent_failure: 'did not work, we are looking into it',
  retained_exception: 'kept, because the law says so',
}

function makeIdempotencyKey() {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) return window.crypto.randomUUID()
  if (typeof window === 'undefined' || !window.crypto?.getRandomValues) throw new Error('secure_random_unavailable')
  const bytes = window.crypto.getRandomValues(new Uint8Array(24))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export default function DataDeletionPage() {
  const router = useRouter()
  const [session, setSession] = useState('loading')
  const [email, setEmail] = useState('')
  const [confirmationCode, setConfirmationCode] = useState('')
  const [busy, setBusy] = useState(null) // 'request' | 'status' while one of the two forms works
  const [notice, setNotice] = useState(null)
  const [statusNotice, setStatusNotice] = useState(null)
  const [requestDone, setRequestDone] = useState(false)
  const [certificateAvailable, setCertificateAvailable] = useState(false)

  useEffect(() => {
    let active = true
    fetch('/api/public/session', { credentials: 'include', cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => { if (active) setSession(result?.isValid && result?.user?.id ? 'authenticated' : 'guest') })
      .catch(() => { if (active) setSession('guest') })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (router.isReady && typeof router.query.confirmation_code === 'string') {
      setConfirmationCode(router.query.confirmation_code)
    }
  }, [router.isReady, router.query.confirmation_code])

  async function submitRequest(event) {
    event.preventDefault()
    setBusy('request')
    setNotice(null)
    try {
      const authenticated = session === 'authenticated'
      const response = await fetch(authenticated
        ? '/api/public/privacy/erasure-request'
        : '/api/public/privacy/erasure-verification', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(authenticated ? { 'Idempotency-Key': makeIdempotencyKey() } : {}),
        },
        body: JSON.stringify(authenticated ? {} : { email }),
      })
      const result = await response.json().catch(() => ({}))
      if (response.status === 429) throw new Error(result.message)
      if (!response.ok) {
        throw new Error({
          authentication_required: 'You were signed out. Reload this page and try again.',
          invalid_email: 'Enter the e-mail address you used when sending your photos.',
          email_failed: 'We could not send the e-mail. Please try again in a few minutes.',
        }[result.error] || 'We could not save your request. Please try again later.')
      }
      setRequestDone(true)
      if (authenticated) {
        setConfirmationCode(result.confirmation_code)
        setNotice({
          severity: 'success',
          title: response.status === 201 ? 'We have your request' : 'You already have an open request',
          message: `${STATE_TEXT[result.status] || STATE_TEXT.received} Keep this code to see how far it is: ${result.confirmation_code}`,
        })
      } else {
        setNotice({ severity: 'info', title: 'Check your e-mail', message: `We sent a link to ${email}. Open it within 30 minutes to confirm your request.` })
      }
    } catch (error) {
      setNotice({ severity: 'error', title: 'Request not sent', message: error.message })
    } finally {
      setBusy(null)
    }
  }

  async function lookupStatus(event) {
    event.preventDefault()
    setStatusNotice(null)
    setCertificateAvailable(false)
    const code = confirmationCode.replaceAll('-', '').trim()
    if (!/^[0-9a-f]{32}$/i.test(code)) {
      setStatusNotice({ severity: 'error', title: 'Check the code', message: 'The code has 32 letters and numbers. You find it in our e-mail.' })
      return
    }
    setBusy('status')
    try {
      const response = await fetch(`/api/public/privacy/deletion-status?confirmation_code=${encodeURIComponent(code)}`, { cache: 'no-store' })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error('not_found')
      const targets = (result.targets || []).map((item) => `${TARGET_NAMES[item.target] || 'Other data'}: ${TARGET_STATUS_TEXT[item.status] || 'waiting'}`)
      setCertificateAvailable(['completed', 'retained_exception'].includes(result.status))
      setStatusNotice({
        severity: 'info',
        title: STATE_TEXT[result.status] || STATE_TEXT.received,
        message: targets.length ? <GdsProse size="sm"><ul>{targets.map((line) => <li key={line}>{line}</li>)}</ul></GdsProse> : undefined,
      })
    } catch {
      setStatusNotice({ severity: 'error', title: 'Request not found', message: 'Check the code and try again.' })
    } finally {
      setBusy(null)
    }
  }

  const stage = {
    id: 'data-erasure-request',
    title: 'Request deletion of your data',
    description: 'Ask us to delete your account and your photos.',
    status: session === 'loading' ? 'loading' : 'ready',
    body: session === 'loading' ? null : (
      <Stack gap="lg">
        <BodyText>
          First we make sure that it is you. Then a person checks the request. Nothing is deleted before that.
        </BodyText>
        <form onSubmit={submitRequest}>
          <Stack gap="md">
            {session === 'authenticated' ? (
              <BodyText>You are signed in, so we know which account it is about.</BodyText>
            ) : (
              <FormField
                label="Email address used for your photos"
                description="We send you a link to confirm that the address is yours."
              >
                <TextInput
                  autoComplete="email"
                  disabled={Boolean(busy)}
                  id="privacy-email"
                  onChange={(event) => setEmail(event.currentTarget.value)}
                  placeholder="you@example.com"
                  required
                  size="md"
                  type="email"
                  value={email}
                />
              </FormField>
            )}
            {requestDone && session === 'authenticated' ? null : (
              <Button disabled={Boolean(busy)} loading={busy === 'request'} type="submit" size="md">
                {session === 'authenticated' ? 'Ask for deletion' : requestDone ? 'Send the link again' : 'Send the link'}
              </Button>
            )}
          </Stack>
        </form>
        {notice ? <InlineAlert title={notice.title} message={notice.message} severity={notice.severity} /> : null}
        <form onSubmit={lookupStatus}>
          <Stack gap="md">
            <FormField label="Confirmation code" description="Did you ask already? Enter the code from your request to see how far it is.">
              <TextInput
                autoComplete="off"
                disabled={Boolean(busy)}
                id="privacy-confirmation-code"
                onChange={(event) => setConfirmationCode(event.currentTarget.value)}
                size="md"
                value={confirmationCode}
              />
            </FormField>
            <Button disabled={Boolean(busy)} loading={busy === 'status'} type="submit" variant="outline" size="md">See how far it is</Button>
          </Stack>
        </form>
        {statusNotice ? <InlineAlert title={statusNotice.title} message={statusNotice.message} severity={statusNotice.severity} /> : null}
        {certificateAvailable && confirmationCode ? (
          <StandaloneLink
            download
            href={`/api/public/privacy/deletion-certificate?confirmation_code=${encodeURIComponent(confirmationCode.replaceAll('-', ''))}`}
          >Download the deletion record (PDF)</StandaloneLink>
        ) : null}
        <BodyText>
          Need help? <Anchor href="mailto:support@doneisbetter.com">Contact support</Anchor>. <Anchor component={Link} href="/privacy">Read the privacy policy</Anchor>.
        </BodyText>
      </Stack>
    ),
  }

  return (
    <>
    <Head>
      <title>Delete my data - DoneIsBetter SSO</title>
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
