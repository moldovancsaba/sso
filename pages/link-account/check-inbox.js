/**
 * After a Google or Facebook sign-in whose address belongs to an account that is not connected yet.
 * WHAT: Tells the person to open the e-mail. Signing in again with the provider sends a new link.
 */
import Head from 'next/head'
import Link from 'next/link'
import { AuthShell, Button, GdsIcon, InlineAlert, Stack, ThemeIcon } from '@sovereignsquad/gds-core/server'
import { withContinuation } from '../../lib/oauthContinuation.mjs'

const PROVIDERS = { google: 'Google', facebook: 'Facebook' }

export async function getServerSideProps({ query }) {
  return {
    props: {
      provider: query.provider === 'google' ? 'google' : 'facebook',
      oauthRequest: typeof query.oauth_request === 'string' ? query.oauth_request : null,
    },
  }
}

export default function CheckInbox({ provider, oauthRequest }) {
  const name = PROVIDERS[provider]
  return (
    <>
      <Head>
        <title>Check your e-mail - DoneIsBetter SSO</title>
      </Head>
      <AuthShell
        brand={
          <ThemeIcon radius="xl" size="var(--gds-icon-size-3xl)" variant="light">
            <GdsIcon name="Mail" size="2xl" />
          </ThemeIcon>
        }
        title={`Connect ${name} to your account`}
      >
        <Stack gap="lg">
          <InlineAlert
            message={`You have an account already. We sent a link to its e-mail address. Open it to connect ${name} and sign in.`}
            severity="info"
            title="Check your e-mail"
          />
          <Button component="a" fullWidth href={withContinuation(`/api/auth/${provider}/login`, { oauthRequest })} size="md" variant="default">
            Send a new link
          </Button>
          <Button component={Link} fullWidth href={withContinuation('/login', { oauthRequest })} size="md" variant="subtle">
            Sign in another way
          </Button>
        </Stack>
      </AuthShell>
    </>
  )
}
