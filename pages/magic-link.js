/**
 * The page every e-mailed link opens.
 *
 * WHAT: Opening it uses nothing up, so a mail program that looks at the link does no harm. The
 *       link counts as used when the person presses the button.
 */
import { useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { AuthShell, BodyText, Button, GdsIcon, InlineAlert, Stack, ThemeIcon } from '@sovereignsquad/gds-core/server'
import { linkProblem, linkProblemCode } from '../lib/magicLinkStatus.mjs'

const ROUTES = {
  public: '/api/public/magic-login',
  admin: '/api/admin/magic-login',
  'admin-script': '/api/admin/magic-link',
}

const PROVIDERS = { google: 'Google', facebook: 'Facebook' }

function wordsFor(typ, provider) {
  if (typ === 'email_verification') {
    return {
      title: 'Confirm your e-mail address',
      text: 'Go on only if you created this account yourself. This confirms your address and signs you in.',
      button: 'Confirm and sign in',
    }
  }
  if (typ === 'social_link') {
    const name = PROVIDERS[provider] || 'the new sign-in'
    return {
      title: `Connect ${name} to your account`,
      text: `Go on only if you have just signed in with ${name} yourself. Then you can use it for this account.`,
      button: `Connect ${name} and sign in`,
    }
  }
  return { title: 'Sign in', text: 'Press the button to finish signing in.', button: 'Continue signing in' }
}

export async function getServerSideProps({ query, res }) {
  // The address holds the one-time token: no other site and no cache may see it.
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  const { readLinkToken } = await import('../lib/magic.mjs')
  const kind = Object.hasOwn(ROUTES, query.kind) ? query.kind : 'public'
  const token = typeof query.token === 'string' ? query.token : ''
  let link
  try {
    link = readLinkToken(kind === 'public' ? 'public' : 'admin', token)
  } catch {
    link = { ok: false }
  }
  return {
    props: {
      kind,
      token: link.ok ? token : '',
      problem: link.ok ? null : linkProblemCode(link.error),
      redirect: typeof query.redirect === 'string' ? query.redirect : null,
      words: wordsFor(link.payload?.typ, link.payload?.provider),
    },
  }
}

export default function MagicLinkPage({ kind, token, problem, redirect, words }) {
  const [loading, setLoading] = useState(false)
  // A link that cannot be used (title, message), or a fault after which the person can try again.
  const [refused, setRefused] = useState(problem ? linkProblem(problem) : null)
  const [error, setError] = useState('')
  const alertRef = useRef(null)

  useEffect(() => {
    if (refused || error) alertRef.current?.focus()
  }, [refused, error])

  async function handleSubmit(event) {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch(ROUTES[kind], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, redirect: redirect || undefined }),
      })
      const data = await res.json()
      if (res.ok) {
        // The button keeps turning until the next page is there.
        window.location.replace(data.redirect)
        return
      }
      if (res.status === 400 || res.status === 410) setRefused(linkProblem(data.error))
      else setError(data.message || 'Something went wrong. Please try again.')
    } catch {
      setError('Something went wrong. Please check your connection and try again.')
    }
    setLoading(false)
  }

  return (
    <>
      <Head>
        <title>{`${words.title} - DoneIsBetter SSO`}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <AuthShell
        brand={
          <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
            <GdsIcon name="Mail" size="2xl" />
          </ThemeIcon>
        }
        title={words.title}
      >
        <Stack gap="lg">
          {refused ? (
            <>
              <InlineAlert focusable message={refused.message} ref={alertRef} severity="error" title={refused.title} />
              <Button component={Link} fullWidth href={kind === 'public' ? '/login' : '/admin'} size="md">
                Back to sign-in
              </Button>
            </>
          ) : (
            <form method="post" onSubmit={handleSubmit}>
              <Stack gap="md">
                <BodyText>{words.text}</BodyText>
                {error ? <InlineAlert focusable ref={alertRef} severity="error" title={error} /> : null}
                <Button fullWidth loading={loading} size="md" type="submit">
                  {words.button}
                </Button>
              </Stack>
            </form>
          )}
        </Stack>
      </AuthShell>
    </>
  )
}
