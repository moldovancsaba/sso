import { useCallback, useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import {
  Badge,
  BodyText,
  Box,
  Button,
  CardTitle,
  Container,
  DataToolbar,
  DetailFactsTable,
  Group,
  InlineAlert,
  MetadataText,
  SectionPanel,
  Select,
  SimpleGrid,
  Stack,
  StateBlock,
  StatusBadge,
} from '@sovereignsquad/gds-core/server'
import { logoutAdmin } from '../../lib/adminAuthFlow.js'
import AdminPageHeader from '../../lib/AdminPageHeader.js'

export async function getServerSideProps(context) {
  // WHAT: Accept either session model, matching /api/admin/session and the activity API's
  //       own requireUnifiedAdmin gate.
  // WHY: This gate used to call getAdminUser directly, which reads only the legacy
  //       `admin-session` cookie. The OAuth admin login issues a `public-session` instead, so
  //       every current admin was redirected to /admin, re-authorized instantly, and sent
  //       straight back here — an endless redirect loop.
  const { resolveAdminIdentity } = await import('../../lib/auth.mjs')

  const identity = await resolveAdminIdentity(context.req)

  if (!identity) {
    return {
      redirect: {
        destination: '/admin?redirect=/admin/activity',
        permanent: false,
      },
    }
  }

  return {
    props: {
      admin: {
        id: identity.user.id,
        email: identity.user.email,
        role: identity.user.role,
      },
    },
  }
}

const eventLabels = {
  access_attempt: 'Access Attempt',
  access_granted: 'Access Granted',
  access_revoked: 'Access Revoked',
  role_changed: 'Role Changed',
  login_success: 'Login Success',
  login_failed: 'Login Failed',
}

function eventStatus(eventType, accessGranted) {
  switch (eventType) {
    case 'access_granted':
      return 'success'
    case 'access_revoked':
      return 'danger'
    case 'role_changed':
      return 'info'
    case 'access_attempt':
      return accessGranted ? 'success' : 'warning'
    case 'login_failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

export default function ActivityDashboard({ admin }) {
  const [expandedLog, setExpandedLog] = useState(null)
  const [eventType, setEventType] = useState('all')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [logs, setLogs] = useState([])
  const [pagination, setPagination] = useState({ total: 0, hasMore: false })
  const [skip, setSkip] = useState(0)
  const [timeRange, setTimeRange] = useState('7d')

  async function handleLogout() {
    try {
      await logoutAdmin()
    } catch (logoutError) {
      console.error('Logout error:', logoutError)
      setError('Logout failed. Please try again.')
    }
  }

  const fetchLogs = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({
        timeRange,
        eventType,
        limit: '50',
        skip: skip.toString(),
      })

      const res = await fetch(`/api/admin/activity?${params}`, {
        credentials: 'include',
      })

      if (!res.ok) {
        throw new Error('Failed to load activity logs')
      }

      const data = await res.json()
      setLogs(data.logs || [])
      setPagination(data.pagination || { total: 0, hasMore: false })
    } catch (err) {
      console.error('Activity fetch error:', err)
      setError(err.message || 'Failed to load activity logs')
    } finally {
      setLoading(false)
    }
  }, [eventType, skip, timeRange])

  useEffect(() => {
    fetchLogs()
  }, [fetchLogs])

  const formatTimestamp = (timestamp) => {
    const date = new Date(timestamp)
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  return (
    <>
      <Head>
        <title>Activity Dashboard - SSO Admin</title>
      </Head>

      <Container py="xl" size="xl">
        <Stack gap="lg">
          <AdminPageHeader
            description="Cross-app user access attempts, permission changes, and login events."
            title="Activity Dashboard"
            admin={admin}
            onLogout={handleLogout}
          />

          <SectionPanel>
          <Stack gap="md">
            <Group align="flex-start" justify="space-between">
              <Stack gap={4}>
                <CardTitle order={2}>
                  Activity Filters
                </CardTitle>
                <MetadataText component="p">
                  Filter audit activity by time range and event family.
                </MetadataText>
              </Stack>
              <Badge variant="light">{pagination.total}</Badge>
            </Group>
            <DataToolbar />
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Select
              data={[
                { label: 'Last 24 hours', value: '24h' },
                { label: 'Last 7 days', value: '7d' },
                { label: 'Last 30 days', value: '30d' },
                { label: 'All time', value: 'all' },
              ]}
              label="Time Range"
              onChange={(value) => {
                setTimeRange(value)
                setSkip(0)
              }}
              value={timeRange}
              allowDeselect={false}
            />
            <Select
              data={[
                { label: 'All Events', value: 'all' },
                { label: 'Access Attempts', value: 'access_attempts' },
                { label: 'Permission Changes', value: 'permission_changes' },
                { label: 'Login Events', value: 'login_events' },
              ]}
              label="Event Type"
              onChange={(value) => {
                setEventType(value)
                setSkip(0)
              }}
              value={eventType}
              allowDeselect={false}
            />
            </SimpleGrid>
          </Stack>
          </SectionPanel>

          {error ? (
            <InlineAlert severity="error" title={error} />
          ) : null}

          {loading ? (
            <SectionPanel>
              <StateBlock
                description="Fetching cross-app access attempts and login events."
                variant="loading"
                title="Loading activity"
              />
            </SectionPanel>
          ) : logs.length === 0 ? (
            <SectionPanel>
              <StateBlock
                description="No activity logs match the selected filters yet."
                variant="empty"
                title="No activity logs found"
              />
            </SectionPanel>
          ) : (
            <Stack gap="md">
              {logs.map((log) => (
                <SectionPanel key={log._id}>
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start">
                      <Stack gap={6}>
                        <Group gap="xs">
                          <StatusBadge status={eventStatus(log.eventType, log.accessGranted)}>
                            {eventLabels[log.eventType] || log.eventType}
                          </StatusBadge>
                          {log.accessGranted === false ? (
                            <StatusBadge status="danger">Denied</StatusBadge>
                          ) : null}
                        </Group>
                        <BodyText>
                          <strong>{log.userName || log.userEmail}</strong> {'->'} <strong>{log.appName}</strong>
                        </BodyText>
                        {log.eventType === 'role_changed' ? (
                          <MetadataText component="p">
                            Role: {log.previousRole} {'->'} {log.newRole}
                          </MetadataText>
                        ) : null}
                        {log.message ? (
                          <MetadataText component="p">
                            {log.message}
                          </MetadataText>
                        ) : null}
                      </Stack>
                      <MetadataText component="p">
                        {formatTimestamp(log.timestamp)}
                      </MetadataText>
                    </Group>

                    <Group justify="flex-start">
                      <Button
                        aria-controls={expandedLog === log._id ? `activity-log-details-${log._id}` : undefined}
                        aria-expanded={expandedLog === log._id}
                        onClick={() => setExpandedLog(expandedLog === log._id ? null : log._id)}
                        size="xs"
                        variant="subtle"
                      >
                        {expandedLog === log._id ? 'Hide details' : 'Show details'}
                      </Button>
                    </Group>

                    {expandedLog === log._id ? (
                      <Box id={`activity-log-details-${log._id}`}>
                        <DetailFactsTable
                          facts={[
                            { id: 'userId', label: 'User ID', value: <code>{log.userId}</code> },
                            { id: 'userEmail', label: 'User Email', value: log.userEmail },
                            { id: 'clientId', label: 'Client ID', value: <code>{log.clientId}</code> },
                            ...(log.currentRole ? [{ id: 'currentRole', label: 'Role', value: log.currentRole }] : []),
                            ...(log.changedBy ? [{ id: 'changedBy', label: 'Changed By', value: log.changedBy }] : []),
                            ...(log.ip ? [{ id: 'ip', label: 'IP Address', value: <code>{log.ip}</code> }] : []),
                          ]}
                        />
                      </Box>
                    ) : null}
                  </Stack>
                </SectionPanel>
              ))}

              {pagination.hasMore ? (
                <Group justify="center">
                  <Button onClick={() => setSkip(skip + 50)} variant="default">
                    Load More
                  </Button>
                </Group>
              ) : null}
            </Stack>
          )}
        </Stack>
      </Container>
    </>
  )
}
