import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Button,
  Container,
  GdsIcon,
  InlineAlert,
  MetricCard,
  SectionPanel,
  SimpleGrid,
  Stack,
  StateBlock,
} from '@sovereignsquad/gds-core/server'
import { fetchAdminJson, isAuthRedirectError, logoutAdmin } from '../../lib/adminAuthFlow.js'
import AdminPageHeader from '../../lib/AdminPageHeader.js'

export default function AdminDashboard() {
  const [admin, setAdmin] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState({
    totalUsers: 0,
    totalClients: 0,
  })

  const loadStats = useCallback(async () => {
    const [usersData, clientsData] = await Promise.all([
      fetchAdminJson('/api/admin/public-users'),
      fetchAdminJson('/api/admin/oauth-clients'),
    ])

    setStats({
      totalUsers: usersData.users?.length || 0,
      totalClients: clientsData.clients?.length || 0,
    })
  }, [])

  const initializePage = useCallback(async () => {
    try {
      const data = await fetchAdminJson('/api/admin/session')
      if (data?.isValid) {
        setAdmin(data.user)
        await loadStats()
      }
    } catch (e) {
      if (!isAuthRedirectError(e)) {
        console.error('Session check error:', e)
        setError('Failed to load the admin dashboard.')
      }
    } finally {
      setLoading(false)
    }
  }, [loadStats])

  useEffect(() => {
    initializePage()
  }, [initializePage])

  async function handleLogout() {
    try {
      await logoutAdmin()
    } catch (e) {
      console.error('Logout error:', e)
      setError('Logout failed. Please try again.')
    }
  }

  if (loading) {
    return (
      <Container py="xl" size="xl">
        <Stack gap="lg">
          <AdminPageHeader
            description="Loading the current admin session."
            title="Admin Dashboard"
          />
          <StateBlock title="Loading dashboard" variant="loading" />
        </Stack>
      </Container>
    )
  }

  if (!admin) {
    return (
      <Container py="xl" size="xl">
        <Stack gap="lg">
          <AdminPageHeader
            description="Admin session is not available."
            title="Admin Dashboard"
          />
          <InlineAlert severity="error" title={error || 'Admin session is not available.'} />
        </Stack>
      </Container>
    )
  }

  return (
    <Container py="xl" size="xl">
      <Stack gap="lg">
        <AdminPageHeader
          description="Operational overview for public users, OAuth clients, and system access."
          title="Admin Dashboard"
          admin={admin}
          onLogout={handleLogout}
        />

        {error ? (
          <InlineAlert severity="error" title={error} />
        ) : null}

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <MetricCard
            description="Registered public accounts managed by this SSO instance."
            icon={<GdsIcon name="Users" size="lg" />}
            label="Total users"
            value={stats.totalUsers}
          />
          <MetricCard
            description="OAuth applications currently configured for the platform."
            icon={<GdsIcon name="Grid" size="lg" />}
            label="OAuth clients"
            value={stats.totalClients}
          />
        </SimpleGrid>

        <SectionPanel
          divided={false}
          title="Quick Actions"
          titleOrder={2}
        >
          <Stack gap="md">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Button component={Link} fullWidth href="/admin/users" leftSection={<GdsIcon name="Users" size="md" />} size="md">
                Manage Users
              </Button>
              <Button component={Link} fullWidth href="/admin/oauth-clients" leftSection={<GdsIcon name="Grid" size="md" />} variant="default" size="md">
                Manage OAuth Clients
              </Button>
              <Button component={Link} fullWidth href="/admin/activity" leftSection={<GdsIcon name="Checklist" size="md" />} variant="default" size="md">
                View Activity
              </Button>
              <Button component={Link} fullWidth href="/admin/privacy-erasure" leftSection={<GdsIcon name="Checklist" size="md" />} variant="default" size="md">
                Review erasure requests
              </Button>
              <Button component={Link} fullWidth href="/docs" leftSection={<GdsIcon name="Checklist" size="md" />} variant="default" size="md">
                Open Documentation
              </Button>
            </SimpleGrid>
          </Stack>
        </SectionPanel>

        <InlineAlert
          live={false}
          message={`Your current runtime role is ${admin.role}.`}
          severity="info"
          title={`Welcome back, ${admin.name || admin.email}.`}
        />
      </Stack>
    </Container>
  )
}
