/**
 * OAuth consent page — /oauth/consent?request_id=<id>
 *
 * WHAT: Shows and decides one server-stored authorization request. Everything on screen comes
 *       from GET /api/oauth/authorization-requests/{id} (the client record, never the URL); the
 *       page sends only the decision to POST .../{id}/decision and navigates to the URL the
 *       server returns. Old `?request=<blob>` links restart through /api/oauth/authorize on the
 *       server (lib/oauth/consentPage.mjs) and nothing from them is rendered.
 * WHY: security-embargo issue 3 (consent-page XSS on Deny, attacker-chosen app names, consent
 *      stored for unvalidated input, missing nonce after first consent).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import { Alert, Anchor, Box, Button, Group, Image, List, Stack, Text, ThemeIcon } from '@mantine/core'
import { IconAlertCircle, IconShieldCheck } from '@tabler/icons-react'
import { AuthShell, StateBlock } from '@sovereignsquad/gds-core/server'
import { consentPageServerProps } from '../../lib/oauth/consentPage.mjs'

export async function getServerSideProps(context) {
  return consentPageServerProps(context)
}

function requestPath(requestId) {
  return `/api/oauth/authorization-requests/${encodeURIComponent(requestId)}`
}

function loginUrlFor(requestId) {
  return `/login?redirect=${encodeURIComponent(`/oauth/consent?request_id=${requestId}`)}`
}

function groupScopes(scopes) {
  const groups = []
  const byCategory = new Map()
  for (const scope of scopes || []) {
    const key = scope.category || 'other'
    if (!byCategory.has(key)) {
      const group = { key, label: scope.category_label || 'Other', items: [] }
      byCategory.set(key, group)
      groups.push(group)
    }
    byCategory.get(key).items.push(scope)
  }
  return groups
}

function ShieldMark() {
  return (
    <ThemeIcon color="brand" radius="xl" size={56} variant="light">
      <IconShieldCheck aria-hidden="true" size={28} stroke={1.8} />
    </ThemeIcon>
  )
}

export default function ConsentPage({ requestId, invalidLink }) {
  // phase: loading | ready | redirecting | expired | used | wrong_user | load_error | failed | answered | invalid
  const [phase, setPhase] = useState(invalidLink || !requestId ? 'invalid' : 'loading')
  const [view, setView] = useState(null)
  const [busy, setBusy] = useState(null)
  const [retryDecision, setRetryDecision] = useState(null)
  const [logoFailed, setLogoFailed] = useState(false)
  const attempts = useRef(0)

  const load = useCallback(async () => {
    if (invalidLink || !requestId) return
    setPhase('loading')
    try {
      const res = await fetch(requestPath(requestId), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      if (res.status === 200) {
        setView(await res.json())
        setPhase('ready')
      } else if (res.status === 401) {
        window.location.assign(loginUrlFor(requestId))
      } else if (res.status === 403) {
        setPhase('wrong_user')
      } else if (res.status === 404) {
        setPhase('expired')
      } else if (res.status === 409) {
        setPhase('used')
      } else {
        setPhase('load_error')
      }
    } catch {
      setPhase('load_error')
    }
  }, [invalidLink, requestId])

  useEffect(() => {
    load()
  }, [load])

  async function decide(decision) {
    setBusy(decision)
    setRetryDecision(null)
    const isRetry = attempts.current > 0
    attempts.current += 1

    let res
    try {
      res = await fetch(`${requestPath(requestId)}/decision`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ decision }),
      })
    } catch {
      setBusy(null)
      setRetryDecision(decision)
      return
    }

    let data = null
    try {
      data = await res.json()
    } catch {
      data = null
    }

    if (res.status === 200 && typeof data?.redirect_url === 'string' && /^https?:\/\//i.test(data.redirect_url)) {
      setPhase('redirecting')
      window.location.assign(data.redirect_url)
      return
    }

    setBusy(null)
    if (res.status === 401) {
      window.location.assign(loginUrlFor(requestId))
    } else if (res.status === 403 && data?.error === 'wrong_user') {
      setPhase('wrong_user')
    } else if (res.status === 404) {
      setPhase('expired')
    } else if (res.status === 409) {
      // A 409 after a retry means the first attempt went through.
      setPhase(isRetry ? 'answered' : 'used')
    } else if (res.status >= 500 || res.status === 429) {
      setRetryDecision(decision)
    } else {
      setPhase('failed')
    }
  }

  async function switchAccount(target) {
    setBusy('switch')
    try {
      await fetch('/api/public/logout', { method: 'POST', credentials: 'same-origin' })
    } catch {
      // The next page asks for a sign-in either way.
    }
    window.location.assign(target)
  }

  const clientName = view?.client?.name || null
  const brand = view?.client?.logo_uri && !logoFailed ? (
    <Image alt={clientName || ''} fit="contain" h={56} onError={() => setLogoFailed(true)} src={view.client.logo_uri} w={56} />
  ) : (
    <ShieldMark />
  )

  let title = 'Allow access'
  let content = null

  if (phase === 'loading') {
    title = 'Checking the request'
    content = <StateBlock title="Loading the request…" variant="loading" />
  } else if (phase === 'redirecting') {
    title = 'Returning to the app'
    content = <StateBlock title={clientName ? `Returning you to ${clientName}…` : 'Returning you to the app…'} variant="loading" />
  } else if (phase === 'expired' || phase === 'used') {
    title = 'Request expired'
    content = (
      <StateBlock
        description="Go back to the app and sign in again."
        title="This request has expired."
        variant="info"
      />
    )
  } else if (phase === 'answered') {
    title = 'Already answered'
    content = <StateBlock description="Return to the app." title="Already answered" variant="success" />
  } else if (phase === 'wrong_user') {
    title = 'Another account'
    content = (
      <StateBlock
        action={(
          <Button loading={busy === 'switch'} onClick={() => switchAccount(loginUrlFor(requestId))} type="button" variant="default">
            Switch account
          </Button>
        )}
        description="Sign in with the account that started this request to continue."
        title="This request belongs to another account"
        variant="permission"
      />
    )
  } else if (phase === 'load_error') {
    title = 'Something went wrong'
    content = (
      <StateBlock
        action={<Button onClick={load} type="button" variant="default">Retry</Button>}
        description="Check your connection and try again."
        title="The request could not be loaded"
        variant="error"
      />
    )
  } else if (phase === 'failed') {
    title = 'Request not completed'
    content = (
      <StateBlock
        description="Go back to the app and sign in again."
        title="This request could not be completed"
        variant="error"
      />
    )
  } else if (phase === 'invalid') {
    title = 'Link not valid'
    content = (
      <StateBlock
        description="Go back to the app and sign in again."
        title="This link is not valid"
        variant="error"
      />
    )
  } else if (phase === 'ready' && view) {
    title = `Allow ${clientName} to use your account?`
    const groups = groupScopes(view.scopes)
    content = (
      <Stack gap="lg">
        <Stack gap={4}>
          <Text>
            <Text component="span" fw={600}>{clientName}</Text> is asking for access to your account.
          </Text>
          {view.client.homepage_uri ? (
            <Anchor href={view.client.homepage_uri} rel="noopener noreferrer" size="sm" target="_blank">
              {view.client.homepage_uri}
            </Anchor>
          ) : null}
          <Text c="dimmed" size="sm">
            {view.user?.name ? `Signed in as ${view.user.name}` : 'Signed in'}
          </Text>
        </Stack>

        <Stack gap="md">
          <Text component="h3" fw={600} size="md">This app will be able to:</Text>
          {groups.map((group) => (
            <Stack gap={4} key={group.key}>
              <Text c="dimmed" component="h4" fw={600} size="sm">{group.label}</Text>
              <List spacing="xs">
                {group.items.map((scope) => (
                  <List.Item key={`${group.key}-${scope.name}`}>
                    <Text component="span" fw={600}>{scope.name}</Text>
                    <Text c="dimmed" component="span">{` — ${scope.description}`}</Text>
                  </List.Item>
                ))}
              </List>
            </Stack>
          ))}
        </Stack>

        {retryDecision ? (
          <Alert color="red" icon={<IconAlertCircle aria-hidden="true" size={18} />} role="alert" title="Your answer was not sent" variant="light">
            <Stack gap="xs">
              <Text size="sm">The connection failed. Your choice was not lost; try again.</Text>
              <Group>
                <Button onClick={() => decide(retryDecision)} size="xs" type="button" variant="default">
                  Retry
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : null}

        <Group grow>
          <Button disabled={Boolean(busy) && busy !== 'approve'} loading={busy === 'approve'} onClick={() => decide('approve')} size="md" type="button">
            Allow
          </Button>
          <Button disabled={Boolean(busy) && busy !== 'deny'} loading={busy === 'deny'} onClick={() => decide('deny')} size="md" type="button" variant="default">
            Deny
          </Button>
        </Group>

        <Group justify="center">
          <Button
            disabled={Boolean(busy)}
            onClick={() => switchAccount(view.switch_account_url)}
            size="sm"
            type="button"
            variant="subtle"
          >
            Not you? Switch account
          </Button>
        </Group>

        <Text c="dimmed" size="sm">
          You can remove this access later from your account page.
        </Text>
      </Stack>
    )
  }

  return (
    <>
      <Head>
        <title>Allow access</title>
      </Head>
      <Box maw={560} mx="auto">
        <AuthShell brand={brand} title={title}>
          <Box aria-busy={phase === 'loading' || phase === 'redirecting'} aria-live="polite">
            {content}
          </Box>
        </AuthShell>
      </Box>
    </>
  )
}
