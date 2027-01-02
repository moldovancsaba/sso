import { useEffect, useState } from 'react'
import Link from 'next/link'
import SiteFooter from '../lib/SiteFooter.js'
import RedirectNotice from '../lib/RedirectNotice.js'
import { LOGOUT_REDIRECT_NOTICE_TEXT } from '../lib/clientRedirect.js'
import {
  AccentPanel,
  BodyText,
  Box,
  Button,
  EditorialHero,
  FeatureBand,
  GdsIcon,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'

const publicNavItems = [
  { id: 'home', label: 'Home', href: '/' },
  { id: 'docs', label: 'For developers', href: '/docs' },
  { id: 'privacy', label: 'Privacy', href: '/privacy' },
  { id: 'terms', label: 'Terms', href: '/terms' },
]

const benefits = [
  {
    description: 'Sign in with your e-mail address, a link we send you, Google or Facebook.',
    icon: <GdsIcon name="Login" size="action" />,
    id: 'sign-in',
    title: 'Sign in your way',
  },
  {
    description: 'See which apps may use your account, and remove an app at any time.',
    icon: <GdsIcon name="Grid" size="action" />,
    id: 'apps',
    title: 'You decide which apps',
  },
  {
    description: 'Change your password, or ask us to delete your account and your photos.',
    icon: <GdsIcon name="Lock" size="action" />,
    id: 'data',
    title: 'Your data is yours',
  },
]

export default function Home() {
  const [hasAdminAccess, setHasAdminAccess] = useState(false)
  const [publicUser, setPublicUser] = useState(null)

  useEffect(() => {
    ;(async () => {
      try {
        const publicRes = await fetch('/api/public/session', { credentials: 'include' })
        if (!publicRes.ok) return

        const data = await publicRes.json()
        if (!data?.isValid) return

        setPublicUser(data.user)

        try {
          const adminRes = await fetch('/api/admin/check-access', { credentials: 'include' })
          // An admin whose admin time is over keeps the button; it leads to the sign-in.
          if (adminRes.ok || (await adminRes.json()).error?.code === 'REAUTH_REQUIRED') {
            setHasAdminAccess(true)
          }
        } catch {}
      } catch {}
    })()
  }, [])

  const heroActions = publicUser
    ? [
        { href: '/account', label: 'My Account', variant: 'primary' },
        ...(hasAdminAccess ? [{ href: '/admin', label: 'SSO Admin', variant: 'secondary' }] : []),
        { href: '/logout', label: 'Logout', variant: 'subtle' },
      ]
    : [
        { href: '/login', label: 'Sign In', variant: 'primary' },
        { href: '/register', label: 'Create Account', variant: 'secondary' },
      ]

  return (
    <PublicShell
      actions={
        !publicUser ? (
          <Button component={Link} href="/login" leftSection={<GdsIcon name="Login" size="sm" />} size="md">
            Sign In
          </Button>
        ) : null
      }
      activeNavId="home"
      brand={
        <Link href="/">
          <Box component="span" display="inline-flex">
            <Box alt="DoneIsBetter SSO" component="img" h="var(--gds-icon-size-2xl)" src="/logo.svg" w="var(--gds-layout-logo-width)" />
          </Box>
        </Link>
      }
      footer={<SiteFooter />}
      headerVariant="branded-quiet"
      maxContentWidth="lg"
      navItems={publicNavItems}
    >
      <Stack gap="2xl" py="xl">
        <RedirectNotice text={LOGOUT_REDIRECT_NOTICE_TEXT} />
        <EditorialHero
          actions={heroActions}
          align="start"
          description={publicUser
            ? 'You are signed in.'
            : 'Create your account once and use it in every app that works with it.'}
          media={<Box alt="" component="img" src="/logo.svg" w="100%" />}
          mediaFade="none"
          title="One account for all our apps"
        />

        <FeatureBand
          bordered
          columns={3}
          items={benefits}
        />

        <AccentPanel title="Are you a developer?" tone="blue" variant="soft-outline">
          <Stack align="flex-start" gap="sm">
            <BodyText>You can add this sign-in to your own app. The documentation shows how.</BodyText>
            <Button component={Link} href="/docs" leftSection={<GdsIcon name="Course" size="sm" />} size="md" variant="default">
              Read the documentation
            </Button>
          </Stack>
        </AccentPanel>
      </Stack>
    </PublicShell>
  )
}
