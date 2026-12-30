import { useEffect, useState } from 'react'
import Link from 'next/link'
import RedirectNotice from '../lib/RedirectNotice.js'
import { LOGOUT_REDIRECT_NOTICE_TEXT } from '../lib/clientRedirect.js'
import {
  AccentPanel,
  Anchor,
  Badge,
  BodyText,
  Box,
  Button,
  ConsumerDashboardGrid,
  ConsumerSection,
  CtaButtonGroup,
  EditorialCard,
  EditorialHero,
  FeatureBand,
  GdsIcon,
  Group,
  MetadataText,
  PublicBrandFooter,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'

const publicNavItems = [
  { id: 'home', label: 'Home', href: '/' },
  { id: 'docs', label: 'Documentation', href: '/docs' },
  { id: 'privacy', label: 'Privacy', href: '/privacy' },
  { id: 'terms', label: 'Terms', href: '/terms' },
]

const capabilityCards = [
  {
    badge: <Badge size="sm" variant="light">Hosted authentication</Badge>,
    description: 'Centralized sign-in, session continuity, account recovery, and public-user access from one governed identity surface.',
    meta: 'Password, magic link, social login, PIN verification, and shared session validation.',
    title: 'User identity and sessions',
  },
  {
    badge: <Badge size="sm" variant="light">Application access</Badge>,
    description: 'OAuth and authorization flows for products that need centralized login, consent, token exchange, and permission-aware session handling.',
    meta: 'OAuth / OIDC flows, public session validation, and per-application access controls.',
    title: 'OAuth and client integrations',
  },
  {
    badge: <Badge size="sm" variant="light">Operational governance</Badge>,
    description: 'Administrative oversight for approvals, activity review, access recovery, and controlled privileged actions.',
    meta: 'Audited operator actions, approval workflows, and unified administrative controls.',
    title: 'Admin and approval controls',
  },
  {
    badge: <Badge leftSection={<GdsIcon name="Building" size="xs" />} size="sm" variant="light">Enterprise readiness</Badge>,
    description: 'The service is structured to support shared identity boundaries, organization-level controls, and future federation-oriented operational models.',
    meta: 'Organization data models, audited operations, and controlled extension points for enterprise use.',
    title: 'Scalable identity foundation',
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
          if (adminRes.ok) {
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
        { href: '/docs/quickstart', label: 'Quick Start', variant: 'subtle' },
      ]

  const capabilityItems = publicUser
    ? [
        {
          description: `Signed in as ${publicUser.email}. Your hosted SSO session is active and ready for account management.`,
          icon: <GdsIcon name="Profile" size="action" />,
          id: 'user-access',
          meta: hasAdminAccess ? 'Admin dashboard access is available on this session.' : 'Standard account access is available on this session.',
          title: 'User access',
        },
        {
          description: 'Integrate centralized authentication into your application with the documented OAuth, session, and permission APIs.',
          icon: <GdsIcon name="Grid" size="action" />,
          id: 'api-integration',
          meta: 'OAuth / OIDC, public sessions, and client permission contracts are documented.',
          title: 'API integration',
        },
        {
          description: 'Public users, operators, and connected apps all use the same audited identity and authorization backbone.',
          icon: <GdsIcon name="Verify" size="action" />,
          id: 'operational-controls',
          meta: 'Approval flows, passwordless entry, PIN verification, and admin guardrails are all in the same service.',
          title: 'Operational controls',
        },
      ]
    : [
        {
          description: 'Hosted sign-in supports password, magic link, social login, and PIN verification from one shared identity surface.',
          icon: <GdsIcon name="Profile" size="action" />,
          id: 'user-access',
          meta: 'Email + password, magic link, Google, Facebook, and PIN-gated completion are supported.',
          title: 'User access',
        },
        {
          description: 'Integrate centralized authentication into your application with the documented OAuth, session, and permission APIs.',
          icon: <GdsIcon name="Grid" size="action" />,
          id: 'api-integration',
          meta: 'OAuth / OIDC, public sessions, and client permission contracts are documented.',
          title: 'API integration',
        },
        {
          description: 'Public users, operators, and connected apps all use the same audited identity and authorization backbone.',
          icon: <GdsIcon name="Verify" size="action" />,
          id: 'operational-controls',
          meta: 'Approval flows, passwordless entry, PIN verification, and admin guardrails are all in the same service.',
          title: 'Operational controls',
        },
      ]

  return (
    <PublicShell
      actions={
        <Group gap="md">
          <Button component={Link} href="/docs" leftSection={<GdsIcon name="Course" size="sm" />} size="md" variant="subtle">
            Docs
          </Button>
          {!publicUser ? (
            <Button component={Link} href="/login" leftSection={<GdsIcon name="Login" size="sm" />} size="md">
              Sign In
            </Button>
          ) : null}
        </Group>
      }
      activeNavId="home"
      brand={
        <Link href="/">
          <Box component="span" display="inline-flex">
            <Box alt="DoneIsBetter SSO" component="img" h="var(--gds-icon-size-2xl)" src="/logo.svg" w="var(--gds-layout-logo-width)" />
          </Box>
        </Link>
      }
      footer={
        <PublicBrandFooter
          actions={
            <CtaButtonGroup
              primary={
                <Button component={Link} href="/docs/quickstart" leftSection={<GdsIcon name="ChevronRight" size="sm" />} size="md">
                  Quick Start
                </Button>
              }
              secondary={
                <Button component={Link} href="/docs/api" leftSection={<GdsIcon name="Course" size="sm" />} variant="default" size="md">
                  API Reference
                </Button>
              }
            />
          }
          brandTitle="DoneIsBetter"
          compact
          description="Universal SSO service for shared identity, OAuth, and centralized account access."
          legal={<MetadataText component="p">© 2025 DoneIsBetter. All rights reserved.</MetadataText>}
          secondary={
            <Group gap="md">
              <Anchor component={Link} href="/privacy">
                Privacy Policy
              </Anchor>
              <Anchor component={Link} href="/terms">
                Terms of Service
              </Anchor>
              <Anchor component={Link} href="/data-deletion">
                Data Deletion
              </Anchor>
            </Group>
          }
        />
      }
      headerVariant="branded-quiet"
      maxContentWidth="lg"
      navItems={publicNavItems}
    >
      <Stack gap="2xl" py="xl">
        <RedirectNotice text={LOGOUT_REDIRECT_NOTICE_TEXT} />
        <EditorialHero
          actions={heroActions}
          align="start"
          description={
            publicUser
              ? 'Your hosted SSO session is active. Manage your account, move into admin operations, or continue integrating OAuth and session flows.'
              : 'Secure single sign-on for public users, admin operators, and third-party OAuth clients from one governed identity platform.'
          }
          eyebrow="Unified identity"
          media={
            <DocsCodeBlock code={`const sso = new SSOClient('https://sso.doneisbetter.com')
const session = await sso.validateSession()`} />
          }
          mediaFade="background-match"
          meta={[
            { icon: <GdsIcon name="Key" size="sm" />, id: 'hosted-auth', label: 'Hosted auth' },
            { icon: <GdsIcon name="Lock" size="sm" />, id: 'oauth-oidc', label: 'OAuth / OIDC' },
            { icon: <GdsIcon name="Verify" size="sm" />, id: 'shared-sessions', label: 'Shared sessions' },
          ]}
          title="Identity for people, operators, and connected applications."
        />

        <FeatureBand
          bordered
          columns={3}
          items={capabilityItems}
        />

        <AccentPanel title="What the service does" tone="blue" variant="soft-outline">
          <Stack gap="sm">
            <BodyText>
              DoneIsBetter SSO gives your products one trusted identity layer for sign-in, session management, access control, and OAuth-based application access.
            </BodyText>
            <MetadataText component="p">
              The same runtime governs public-user authentication, internal operator controls, approval workflows, account recovery, and per-application authorization state.
            </MetadataText>
          </Stack>
        </AccentPanel>

        <ConsumerSection
          description="The platform provides one governed identity layer for sign-in, sessions, application access, and operational control."
          title="Core service capabilities"
        >
          <ConsumerDashboardGrid columns={2}>
            {capabilityCards.map((item) => (
              <EditorialCard
                key={item.title}
                badge={item.badge}
                description={item.description}
                media={<GdsIcon name="Globe" size="2xl" />}
                meta={item.meta}
                title={item.title}
                tone={item.title === 'Scalable identity foundation' ? 'cool' : 'default'}
              />
            ))}
          </ConsumerDashboardGrid>
        </ConsumerSection>
      </Stack>
    </PublicShell>
  )
}
