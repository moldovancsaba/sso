/**
 * lib/AdminPageHeader.js
 * WHAT: The header every admin page shows: browser title, title, signed-in admin, logout, section
 *       tabs, and the message after a change was lost to a forced sign-in.
 * WHY: Five pages repeated the same markup and their tab lists had drifted apart.
 */
import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { PageHeader } from '@sovereignsquad/gds-admin/server'
import {
  ActionIcon,
  GdsIcon,
  GdsTabNav,
  Group,
  InlineAlert,
  MetadataText,
  SectionPanel,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { takeChangeNotSaved } from './adminAuthFlow.js'

const adminNavItems = [
  { href: '/admin/dashboard', label: 'Dashboard' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/activity', label: 'Activity' },
  { href: '/admin/oauth-clients', label: 'Clients' },
  { href: '/admin/privacy-erasure', label: 'Deletion requests' },
]

export default function AdminPageHeader({ title, description, admin, onLogout, actions }) {
  const router = useRouter()
  const [changeNotSaved, setChangeNotSaved] = useState(false)
  const signedIn = Boolean(admin)

  // Only once the page knows the admin: before that it shows a loading header that is thrown away.
  useEffect(() => {
    if (signedIn && takeChangeNotSaved()) setChangeNotSaved(true)
  }, [signedIn])

  return (
    <>
    <Head>
      <title>{`${title} - SSO Admin`}</title>
    </Head>
    <SectionPanel>
      <Stack gap="stack-gap">
        <PageHeader
          description={description}
          primaryAction={onLogout ? (
            <ActionIcon aria-label="Logout" color="gray" onClick={onLogout} size="xl" variant="default">
              <GdsIcon name="Logout" size="md" />
            </ActionIcon>
          ) : null}
          secondaryActions={admin || actions ? (
            <Group gap="inline-gap" wrap="wrap">
              {admin ? <MetadataText>{admin.email} ({admin.role})</MetadataText> : null}
              {actions}
            </Group>
          ) : null}
          title={title}
        />
        <GdsTabNav
          activeHref={router.pathname}
          ariaLabel="Admin sections"
          items={adminNavItems}
          linkComponent={Link}
          overflow="wrap"
        />
      </Stack>
    </SectionPanel>
    {changeNotSaved ? (
      <InlineAlert
        message="You had to sign in again before it could be saved. Please make the change once more."
        onClose={() => setChangeNotSaved(false)}
        severity="warning"
        title="Your last change was not saved"
      />
    ) : null}
    </>
  )
}
