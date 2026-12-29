/**
 * lib/AdminPageHeader.js
 * WHAT: The header every admin page shows: title, signed-in admin, logout and section tabs.
 * WHY: Five pages repeated the same markup and their tab lists had drifted apart.
 */
import Link from 'next/link'
import { useRouter } from 'next/router'
import { PageHeader } from '@sovereignsquad/gds-admin/server'
import {
  ActionIcon,
  GdsIcon,
  GdsTabNav,
  Group,
  MetadataText,
  SectionPanel,
  Stack,
} from '@sovereignsquad/gds-core/server'

const adminNavItems = [
  { href: '/admin/dashboard', label: 'Dashboard' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/activity', label: 'Activity' },
  { href: '/admin/oauth-clients', label: 'Clients' },
  { href: '/admin/privacy-erasure', label: 'Privacy erasure' },
]

export default function AdminPageHeader({ title, description, admin, onLogout, actions }) {
  const router = useRouter()

  return (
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
  )
}
