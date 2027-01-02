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
import {
  AuthShell,
  BodyText,
  Box,
  Button,
  GdsIcon,
  GdsLogoLockup,
  GdsMediaFrame,
  GdsProse,
  Group,
  InlineAlert,
  InlineEmphasis,
  InlineText,
  LabelText,
  Stack,
  StateBlock,
  ThemeIcon,
} from '@sovereignsquad/gds-core/server'
import { consentPageServerProps } from '../../lib/oauth/consentPage.mjs'
import StandaloneLink from '../../lib/StandaloneLink.js'

export async function getServerSideProps(context) {
  const result = await consentPageServerProps(context)
  // /api/oauth/authorize sends people here when it cannot send them back to the app.
  if (result.props && context.query.error === 'server_error') result.props.failed = true
  return result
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
    <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
      <GdsIcon name="Verify" size="2xl" />
    </ThemeIcon>
  )
}

export default function ConsentPage({ requestId, invalidLink, failed = false }) {
  // phase: loading | ready | redirecting | expired | used | wrong_user | load_error | failed | answered | invalid
  const [phase, setPhase] = useState(failed ? 'failed' : invalidLink || !requestId ? 'invalid' : 'loading')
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
    <GdsLogoLockup
      mark={(
        <GdsMediaFrame aspectRatio="square" fit="contain">
          <Box alt={clientName || ''} component="img" h="var(--gds-icon-size-3xl)" onError={() => setLogoFailed(true)} src={view.client.logo_uri} w="var(--gds-icon-size-3xl)" />
        </GdsMediaFrame>
      )}
    />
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
          <Button loading={busy === 'switch'} onClick={() => switchAccount(loginUrlFor(requestId))} type="button" variant="default" size="md">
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
        action={<Button onClick={load} type="button" variant="default" size="md">Retry</Button>}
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
        <Stack gap="var(--gds-space-2xs)">
          <BodyText>
            <InlineEmphasis>{clientName}</InlineEmphasis> is asking for access to your account.
          </BodyText>
          {view.client.homepage_uri ? (
            <StandaloneLink href={view.client.homepage_uri} rel="noopener noreferrer" target="_blank">
              {view.client.homepage_uri}
            </StandaloneLink>
          ) : null}
          <BodyText>
            {view.user?.name ? `Signed in as ${view.user.name}` : 'Signed in'}
          </BodyText>
        </Stack>

        <Stack gap="md">
          <LabelText component="p">This app will be able to:</LabelText>
          {groups.map((group) => (
            <Stack gap="var(--gds-space-2xs)" key={group.key}>
              <LabelText component="p">{group.label}</LabelText>
              <GdsProse size="sm"><ul>
                {group.items.map((scope) => (
                  <li key={`${group.key}-${scope.name}`}>
                    <InlineEmphasis>{scope.name}</InlineEmphasis>
                    <InlineText>{`: ${scope.description}`}</InlineText>
                  </li>
                ))}
              </ul></GdsProse>
            </Stack>
          ))}
        </Stack>

        {retryDecision ? (
          <InlineAlert
            action={(
              <Button onClick={() => decide(retryDecision)} size="md" type="button" variant="default">
                Retry
              </Button>
            )}
            message="The connection failed. Your choice was not lost; try again."
            severity="error"
            title="Your answer was not sent"
          />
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
            size="md"
            type="button"
            variant="subtle"
          >
            Not you? Switch account
          </Button>
        </Group>

        <BodyText>
          You can remove this access later from your account page.
        </BodyText>
      </Stack>
    )
  }

  return (
    <>
      <Head>
        <title>{`${title} - DoneIsBetter SSO`}</title>
      </Head>
      <AuthShell brand={brand} title={title}>
        <Box aria-busy={phase === 'loading' || phase === 'redirecting'} aria-live="polite">
          {content}
        </Box>
      </AuthShell>
    </>
  )
}
