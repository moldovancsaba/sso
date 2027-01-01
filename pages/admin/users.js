import { useCallback, useEffect, useState } from 'react'
import {
  Badge,
  BodyText,
  Button,
  CardTitle,
  Container,
  DataToolbar,
  Group,
  InlineAlert,
  LabelText,
  MetadataText,
  Modal,
  ProviderIdentityButtonGroup,
  SectionPanel,
  Select,
  SimpleGrid,
  Stack,
  StateBlock,
  StatusBadge,
  TextInput,
} from '@sovereignsquad/gds-core/server'
import { useGdsConfirm, useGdsToasts } from '@sovereignsquad/gds-core/client'
import { ResponsiveDataView } from '@sovereignsquad/gds-admin/client'
import { fetchAdminJson, isAuthRedirectError, logoutAdmin } from '../../lib/adminAuthFlow.js'
import AdminPageHeader from '../../lib/AdminPageHeader.js'
import { useFreshAdminSignIn } from '../../lib/useFreshAdminSignIn.js'

const PAGE_SIZE = 25

function loginMethodLabel(method) {
  if (method === 'password') return 'Email+Password'
  return method.charAt(0).toUpperCase() + method.slice(1)
}

const APP_ACCESS_LABELS = { approved: 'Approved', pending: 'Waiting for approval', revoked: 'Access revoked' }

// WHAT: An app without a stored record reads "No access".
// WHY: The API answers `revoked` for it too, which looked as if somebody had taken access away.
function appAccessLabel(app) {
  return app.hasRecord === false ? 'No access' : APP_ACCESS_LABELS[app.status] || app.status
}

function openUserDetails(user, setSelectedUser, setShowDetails) {
  setSelectedUser(user)
  setShowDetails(true)
}

export default function AdminUsersPage() {
  const { confirm, confirmDestructive } = useGdsConfirm()
  const { notifyActionComplete, notifyError } = useGdsToasts()
  const ensureFreshSignIn = useFreshAdminSignIn()
  const [admin, setAdmin] = useState(null)
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [sortBy, setSortBy] = useState('createdAt')
  const [sortOrder, setSortOrder] = useState('desc')
  const [selectedUser, setSelectedUser] = useState(null)
  const [showDetails, setShowDetails] = useState(false)
  const [actionLoading, setActionLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  const [appPermissions, setAppPermissions] = useState([])
  const [appPermissionsLoading, setAppPermissionsLoading] = useState(false)
  const [appPermissionsError, setAppPermissionsError] = useState('')
  const [appActionLoading, setAppActionLoading] = useState({})
  const [selectedRoles, setSelectedRoles] = useState({})

  const [linkingProvider, setLinkingProvider] = useState(null)
  const [linkFormData, setLinkFormData] = useState({ providerId: '', email: '', name: '', picture: '' })
  const [linkLoading, setLinkLoading] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [unlinkLoading, setUnlinkLoading] = useState(false)

  const fetchUsers = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({
        filter,
        sortBy,
        sortOrder,
      })

      const data = await fetchAdminJson(`/api/admin/public-users?${params}`)
      setUsers(data.users || [])
      setLoadError('')
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        console.error('Failed to fetch users:', err)
        setLoadError(err.message || 'The user list could not be loaded.')
      }
    } finally {
      setLoading(false)
    }
  }, [filter, sortBy, sortOrder])

  const checkSession = useCallback(async () => {
    try {
      const data = await fetchAdminJson('/api/admin/session')
      if (data?.isValid) {
        setAdmin(data.user)
      }
    } catch (e) {
      if (!isAuthRedirectError(e)) {
        console.error('Session check error:', e)
      }
    }
  }, [])

  useEffect(() => {
    checkSession()
  }, [checkSession])

  useEffect(() => {
    if (admin) {
      fetchUsers()
    }
  }, [admin, fetchUsers])

  useEffect(() => {
    if (showDetails && selectedUser?.id) {
      fetchAppPermissions(selectedUser.id)
    } else if (!showDetails) {
      setAppPermissions([])
      setAppPermissionsError('')
      setAppPermissionsLoading(false)
      setAppActionLoading({})
      setSelectedRoles({})
      setLinkingProvider(null)
      setLinkFormData({ providerId: '', email: '', name: '', picture: '' })
      setLinkError('')
    }
  }, [showDetails, selectedUser?.id])

  const filteredUsers = users.filter((user) => {
    if (!search) return true
    const searchLower = search.toLowerCase()
    return (
      user.email?.toLowerCase().includes(searchLower) ||
      user.name?.toLowerCase().includes(searchLower) ||
      user.id?.toLowerCase().includes(searchLower)
    )
  })

  const formatDate = (dateString) => {
    if (!dateString) return 'Never'
    return new Date(dateString).toLocaleString()
  }

  const fetchAppPermissions = async (userId) => {
    setAppPermissionsLoading(true)
    setAppPermissionsError('')

    try {
      const data = await fetchAdminJson(`/api/admin/app-permissions/${userId}`)
      setAppPermissions(data.apps || [])

      const roles = {}
      for (const app of data.apps || []) {
        roles[app.clientId] = app.role === 'admin' || app.role === 'user' ? app.role : 'user'
      }
      setSelectedRoles(roles)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        console.error('Failed to fetch app permissions:', err)
        setAppPermissionsError(err.message || 'Connection error. Please check your internet and try again.')
        setAppPermissions([])
      }
    } finally {
      setAppPermissionsLoading(false)
    }
  }

  const handleDisableUser = async (userId) => {
    const confirmed = await confirm({ title: 'Disable user account', message: 'They will not be able to log in.', confirmAction: 'confirm', danger: true })
    if (!confirmed) return
    setActionLoading(true)
    try {
      const result = await fetchAdminJson(`/api/admin/public-users/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'disabled' }),
      })

      // WHAT: Disabling also signs the user out everywhere; say how much was ended.
      const sessions = Number(result?.revokedSessions || 0)
      const tokens = Number(result?.revokedRefreshTokens || 0)
      notifyActionComplete({
        title: 'User disabled',
        message: `Ended ${sessions} ${sessions === 1 ? 'session' : 'sessions'} and ${tokens} app ${tokens === 1 ? 'sign-in' : 'sign-ins'}.`,
      })
      fetchUsers()
      setShowDetails(false)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: err.data?.message || 'User not disabled' })
      }
    } finally {
      setActionLoading(false)
    }
  }

  const handleEnableUser = async (userId) => {
    setActionLoading(true)
    try {
      await fetchAdminJson(`/api/admin/public-users/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'active' }),
      })

      notifyActionComplete({ title: 'User enabled' })
      fetchUsers()
      setShowDetails(false)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: 'User not enabled', message: err.message })
      }
    } finally {
      setActionLoading(false)
    }
  }

  const handleDeleteUser = async (userId, userEmail) => {
    const confirmed = await confirmDestructive({
      title: 'Permanently delete user',
      message: 'This cannot be undone and removes all associated data.',
      targetName: userEmail,
      requireTypedTarget: true,
    })
    if (!confirmed) return

    setActionLoading(true)
    try {
      await fetchAdminJson(`/api/admin/public-users/${userId}`, {
        method: 'DELETE',
      })

      notifyActionComplete({ title: 'User deleted' })
      fetchUsers()
      setShowDetails(false)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: 'User not deleted', message: err.message })
      }
    } finally {
      setActionLoading(false)
    }
  }

  const handleGrantAccess = async (userId, clientId, role) => {
    setAppActionLoading((prev) => ({ ...prev, [clientId]: true }))

    try {
      await fetchAdminJson(`/api/admin/app-permissions/${userId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, role, status: 'approved' }),
      })

      notifyActionComplete({ title: `Access granted as ${role}` })
      await fetchAppPermissions(userId)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        console.error('Failed to grant access:', err)
        notifyError({ title: 'Access not granted', message: err.message })
      }
    } finally {
      setAppActionLoading((prev) => ({ ...prev, [clientId]: false }))
    }
  }

  const handleRevokeAccess = async (userId, clientId, appName) => {
    const confirmed = await confirm({
      title: 'Revoke application access',
      message: 'They will no longer be able to log in to this application.',
      targetName: appName,
      confirmAction: 'confirm',
      danger: true,
    })
    if (!confirmed) {
      return
    }

    setAppActionLoading((prev) => ({ ...prev, [clientId]: true }))

    try {
      await fetchAdminJson(`/api/admin/app-permissions/${userId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId }),
      })

      notifyActionComplete({ title: 'Access revoked successfully' })
      await fetchAppPermissions(userId)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        console.error('Failed to revoke access:', err)
        notifyError({ title: 'Access not revoked', message: err.message })
      }
    } finally {
      setAppActionLoading((prev) => ({ ...prev, [clientId]: false }))
    }
  }

  const handleChangeRole = async (userId, clientId, newRole) => {
    setAppActionLoading((prev) => ({ ...prev, [clientId]: true }))

    try {
      await fetchAdminJson(`/api/admin/app-permissions/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, role: newRole }),
      })

      notifyActionComplete({ title: `Role changed to ${newRole}` })
      await fetchAppPermissions(userId)
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        console.error('Failed to change role:', err)
        notifyError({ title: 'Role not changed', message: err.message })
      }
    } finally {
      setAppActionLoading((prev) => ({ ...prev, [clientId]: false }))
    }
  }

  const handleRoleSelectChange = (clientId, newRole) => {
    setSelectedRoles((prev) => ({ ...prev, [clientId]: newRole }))
  }

  const handleLinkProvider = async (userId, provider, formData) => {
    setLinkLoading(true)
    setLinkError('')

    try {
      await fetchAdminJson(`/api/admin/public-users/${userId}/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, providerData: formData }),
      })

      notifyActionComplete({ title: `${provider} linked successfully` })
      setLinkingProvider(null)
      setLinkFormData({ providerId: '', email: '', name: '', picture: '' })
      fetchUsers()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setLinkError(err.message || 'Connection error')
      }
    } finally {
      setLinkLoading(false)
    }
  }

  const handleAdminUnlinkProvider = async (userId, provider) => {
    const providerName = provider === 'password' ? 'Email+Password' : provider.charAt(0).toUpperCase() + provider.slice(1)
    const confirmed = await confirm({ title: `Unlink ${providerName}`, message: "The provider is removed from this user's account.", confirmAction: 'confirm', danger: true })
    if (!confirmed) return

    setUnlinkLoading(true)
    try {
      await fetchAdminJson(`/api/admin/public-users/${userId}/unlink/${provider}`, {
        method: 'DELETE',
      })

      fetchUsers()
      notifyActionComplete({ title: `${providerName} unlinked` })
      if (selectedUser) {
        setSelectedUser((prev) => ({
          ...prev,
          loginMethods: prev.loginMethods.filter((method) => method !== provider),
        }))
      }
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: `${providerName} not unlinked`, message: err.data?.details || err.message })
      }
    } finally {
      setUnlinkLoading(false)
    }
  }

  async function handleLogout() {
    try {
      await logoutAdmin()
    } catch (logoutError) {
      console.error('Logout error:', logoutError)
      notifyError({ title: 'You are still signed in', message: 'The sign-out did not work. Please try again.' })
    }
  }

  if (!admin) {
    return (
      <Container py="xl" size="xl">
        <Stack gap="lg">
          <AdminPageHeader
            description="Loading the admin user list."
            title="User Management"
          />
          <SectionPanel>
            <StateBlock
              description="Loading the current admin user list."
              variant="loading"
              title="Loading users"
            />
          </SectionPanel>
        </Stack>
      </Container>
    )
  }

  return (
      <Container py="xl" size="xl">
        <Stack gap="lg">
          <AdminPageHeader
            description="Manage public users, linked login methods, and per-application access."
            title="User Management"
            admin={admin}
            onLogout={handleLogout}
          />

        {loadError ? (
          <InlineAlert severity="error" title={loadError} />
        ) : null}

        <SectionPanel
          description="Search, filter, and sort the public user directory."
          divided={false}
          title="Directory Controls"
          titleOrder={2}
        >
          <Stack gap="md">
            <DataToolbar />
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              label="Search"
              onChange={(event) => {
                setSearch(event.currentTarget.value)
                setVisibleCount(PAGE_SIZE)
              }}
              placeholder="Email, name, or ID..."
              size="md"
              value={search}
            />
            <Select
              data={[
                { label: 'All Users', value: 'all' },
                { label: 'Active Only', value: 'active' },
                { label: 'Disabled Only', value: 'disabled' },
              ]}
              label="Status Filter"
              onChange={(value) => {
                setFilter(value)
                setVisibleCount(PAGE_SIZE)
              }}
              size="md"
              value={filter}
              allowDeselect={false}
            />
            <Select
              data={[
                { label: 'Registration Date', value: 'createdAt' },
                { label: 'Email', value: 'email' },
                { label: 'Last Login', value: 'lastLoginAt' },
              ]}
              label="Sort By"
              onChange={(value) => {
                setSortBy(value)
                setSortOrder(value === 'email' ? 'asc' : 'desc')
                setVisibleCount(PAGE_SIZE)
              }}
              size="md"
              value={sortBy}
              allowDeselect={false}
            />
            <Select
              data={sortBy === 'email'
                ? [
                    { label: 'A to Z', value: 'asc' },
                    { label: 'Z to A', value: 'desc' },
                  ]
                : [
                    { label: 'Newest First', value: 'desc' },
                    { label: 'Oldest First', value: 'asc' },
                  ]}
              label="Sort Order"
              onChange={(value) => {
                setSortOrder(value)
                setVisibleCount(PAGE_SIZE)
              }}
              size="md"
              value={sortOrder}
              allowDeselect={false}
            />
            </SimpleGrid>
          </Stack>
        </SectionPanel>

        <SectionPanel
          action={<Badge variant="light">{filteredUsers.length}</Badge>}
          divided={false}
          title="Users"
          titleOrder={2}
        >
          <Stack gap="md">
            <ResponsiveDataView
              columns={[
                { key: 'email', label: 'Email' },
                {
                  key: 'name',
                  label: 'Name',
                  render: (user) => user.name || '-',
                },
                {
                  key: 'loginMethods',
                  label: 'Login Methods',
                  render: (user) => (
                    <Group gap="var(--gds-space-2xs)">
                      {user.loginMethods?.length ? user.loginMethods.map((method) => (
                        <StatusBadge key={method} status="neutral">
                          {loginMethodLabel(method)}
                        </StatusBadge>
                      )) : (
                        <MetadataText component="p">
                          -
                        </MetadataText>
                      )}
                    </Group>
                  ),
                },
                {
                  key: 'status',
                  label: 'Status',
                  render: (user) => (
                    <Group miw="max-content">
                      <StatusBadge status={(user.status || 'active') === 'active' ? 'success' : 'danger'}>
                        {user.status || 'active'}
                      </StatusBadge>
                    </Group>
                  ),
                },
                {
                  key: 'createdAt',
                  label: 'Registered',
                  render: (user) => formatDate(user.createdAt),
                },
                {
                  key: 'lastLoginAt',
                  label: 'Last Login',
                  render: (user) => formatDate(user.lastLoginAt),
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (user) => (
                    <Button
                      onClick={() => openUserDetails(user, setSelectedUser, setShowDetails)}
                      size="md"
                      variant="default"
                    >
                      Manage
                    </Button>
                  ),
                },
              ]}
              data={filteredUsers.slice(0, visibleCount)}
              emptyDescription="No users match the current search and status filters."
              emptyTitle="No users found"
              getRowKey={(user) => user.id}
              loading={loading}
              renderCard={(user) => (
                <SectionPanel key={user.id}>
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start">
                      <Stack gap="var(--gds-space-2xs)">
                        <LabelText component="p">{user.email}</LabelText>
                        <MetadataText component="p">{user.name || 'No name set'}</MetadataText>
                      </Stack>
                      <StatusBadge status={(user.status || 'active') === 'active' ? 'success' : 'danger'}>
                        {user.status || 'active'}
                      </StatusBadge>
                    </Group>
                    <Group gap="var(--gds-space-2xs)" wrap="wrap">
                      {user.loginMethods?.length ? user.loginMethods.map((method) => (
                        <StatusBadge key={method} status="neutral">
                          {loginMethodLabel(method)}
                        </StatusBadge>
                      )) : <MetadataText component="p">No login methods</MetadataText>}
                    </Group>
                    <MetadataText component="p">Registered: {formatDate(user.createdAt)}</MetadataText>
                    <MetadataText component="p">Last login: {formatDate(user.lastLoginAt)}</MetadataText>
                    <Button
                      onClick={() => openUserDetails(user, setSelectedUser, setShowDetails)}
                      size="md"
                      variant="default"
                    >
                      Manage
                    </Button>
                  </Stack>
                </SectionPanel>
              )}
            />
            {filteredUsers.length > visibleCount ? (
              <Stack align="center" gap="xs">
                <MetadataText component="p">Showing {visibleCount} of {filteredUsers.length} users</MetadataText>
                <Button onClick={() => setVisibleCount((count) => count + PAGE_SIZE)} size="md" variant="default">
                  Load more
                </Button>
              </Stack>
            ) : null}
          </Stack>
        </SectionPanel>

        <Modal
          onClose={() => {
            setShowDetails(false)
            setSelectedUser(null)
          }}
          opened={showDetails && Boolean(selectedUser)}
          size="xl"
          title="User Details"
        >
          {selectedUser ? (
            <Stack gap="lg">
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <BodyText><strong>ID:</strong> {selectedUser.id}</BodyText>
                <BodyText><strong>Email:</strong> {selectedUser.email}</BodyText>
                <BodyText><strong>Name:</strong> {selectedUser.name || 'Not set'}</BodyText>
                <BodyText><strong>Status:</strong> {selectedUser.status || 'active'}</BodyText>
                <BodyText><strong>Email Verified:</strong> {selectedUser.emailVerified !== false ? 'Yes' : 'No'}</BodyText>
                <BodyText><strong>Created:</strong> {formatDate(selectedUser.createdAt)}</BodyText>
                <BodyText><strong>Last Login:</strong> {formatDate(selectedUser.lastLoginAt)}</BodyText>
                <BodyText><strong>Login Count:</strong> {selectedUser.loginCount || 0}</BodyText>
              </SimpleGrid>

              <CardTitle order={3}>Login Methods</CardTitle>
              <Group gap="sm" wrap="wrap">
                {selectedUser.loginMethods?.length ? selectedUser.loginMethods.map((method) => {
                  const disableUnlink = (selectedUser.loginMethods?.length || 0) <= 1
                  return (
                    <SectionPanel key={method}>
                      <Group justify="space-between" align="flex-start">
                        <Stack gap="var(--gds-space-2xs)">
                          <LabelText component="p">{loginMethodLabel(method)}</LabelText>
                          <StatusBadge status="success">Linked</StatusBadge>
                        </Stack>
                        <Button
                          color="red"
                          disabled={unlinkLoading || disableUnlink}
                          onClick={() => handleAdminUnlinkProvider(selectedUser.id, method)}
                          size="md"
                          variant="light"
                        >
                          Unlink
                        </Button>
                      </Group>
                    </SectionPanel>
                  )
                }) : <MetadataText component="p">No login methods available.</MetadataText>}
              </Group>

              <CardTitle order={3}>Application Access</CardTitle>
              <InlineAlert severity="info" title="You are acting as an SSO administrator. Assigned roles here apply within the selected application, not within the SSO system itself." />

              {appPermissionsError ? (
                <InlineAlert
                  action={(
                    <Button onClick={() => fetchAppPermissions(selectedUser.id)} size="md" variant="default">
                      Retry
                    </Button>
                  )}
                  severity="error"
                  title={appPermissionsError}
                />
              ) : null}

              {appPermissionsLoading ? (
                <StateBlock
                  description="Loading the selected user's application permissions."
                  variant="loading"
                  title="Loading application access"
                />
              ) : appPermissions.length === 0 ? (
                <StateBlock
                  description="This user has no integrated applications available for permission management."
                  variant="empty"
                  title="No applications available"
                />
              ) : (
                <SimpleGrid cols={{ base: 1, md: 2 }}>
                  {appPermissions.map((app) => {
                    const isLoading = appActionLoading[app.clientId]
                    const isApproved = app.status === 'approved'
                    const isPending = app.status === 'pending'
                    const currentRole = selectedRoles[app.clientId] || 'user'

                    return (
                      <SectionPanel key={app.clientId}>
                        <Stack gap="sm">
                          <div>
                            <LabelText component="p">{app.name}</LabelText>
                            {app.description ? (
                              <MetadataText component="p">{app.description}</MetadataText>
                            ) : null}
                          </div>
                          <Group gap="xs">
                            <StatusBadge status={isApproved ? 'success' : isPending ? 'warning' : 'neutral'}>
                              {appAccessLabel(app)}
                            </StatusBadge>
                            {app.role && app.role !== 'none' ? <Badge variant="outline">Role: {app.role}</Badge> : null}
                          </Group>
                          <Select
                            aria-label={`Role in ${app.name}`}
                            data={[
                              { label: 'User', value: 'user' },
                              { label: 'Admin', value: 'admin' },
                            ]}
                            onChange={(value) => handleRoleSelectChange(app.clientId, value)}
                            size="md"
                            value={currentRole}
                            allowDeselect={false}
                          />

                          {!isApproved ? (
                            <Button
                              disabled={isLoading || appPermissionsLoading}
                              onClick={() => handleGrantAccess(selectedUser.id, app.clientId, currentRole)}
                              loading={isLoading}
                              size="md"
                            >
                              {isPending ? 'Approve' : 'Grant Access'}
                            </Button>
                          ) : (
                            <SimpleGrid cols={{ base: 1, sm: 2 }}>
                              <Button
                                disabled={isLoading || appPermissionsLoading}
                                onClick={() => handleChangeRole(selectedUser.id, app.clientId, currentRole)}
                                loading={isLoading}
                                size="md"
                                variant="default"
                              >
                                Save role
                              </Button>
                              <Button
                                color="red"
                                disabled={isLoading || appPermissionsLoading}
                                onClick={() => handleRevokeAccess(selectedUser.id, app.clientId, app.name)}
                                loading={isLoading}
                                size="md"
                              >
                                Revoke
                              </Button>
                            </SimpleGrid>
                          )}
                        </Stack>
                      </SectionPanel>
                    )
                  })}
                </SimpleGrid>
              )}

              <CardTitle order={3}>Link Social Provider</CardTitle>
              {!linkingProvider ? (
                <Stack gap="xs">
                  <ProviderIdentityButtonGroup
                    layout="grid"
                    providers={['facebook', 'google']
                      .filter((provider) => !selectedUser.loginMethods?.includes(provider))
                      .map((provider) => ({
                        provider,
                        label: `Link ${provider === 'facebook' ? 'Facebook' : 'Google'}`,
                        onClick: async () => {
                          if (!await ensureFreshSignIn()) return
                          setLinkingProvider(provider)
                          setLinkFormData({ providerId: '', email: '', name: '', picture: '' })
                          setLinkError('')
                        },
                      }))}
                  />
                  {selectedUser.loginMethods?.includes('facebook') && selectedUser.loginMethods?.includes('google') ? (
                    <MetadataText component="p">All social providers are already linked.</MetadataText>
                  ) : null}
                </Stack>
              ) : (
                <SectionPanel>
                  <Stack gap="sm">
                    <Group justify="space-between">
                      <LabelText component="p">Link {linkingProvider === 'facebook' ? 'Facebook' : 'Google'} Account</LabelText>
                      <Button onClick={() => {
                        setLinkingProvider(null)
                        setLinkFormData({ providerId: '', email: '', name: '', picture: '' })
                        setLinkError('')
                      }} size="md" variant="default">
                        Cancel
                      </Button>
                    </Group>
                    <TextInput
                      label={`${linkingProvider === 'facebook' ? 'Facebook' : 'Google'} ID`}
                      onChange={(event) => setLinkFormData({ ...linkFormData, providerId: event.currentTarget.value })}
                      size="md"
                      value={linkFormData.providerId}
                    />
                    <TextInput
                      label="Email"
                      onChange={(event) => setLinkFormData({ ...linkFormData, email: event.currentTarget.value })}
                      size="md"
                      value={linkFormData.email}
                    />
                    <TextInput
                      label="Name"
                      onChange={(event) => setLinkFormData({ ...linkFormData, name: event.currentTarget.value })}
                      size="md"
                      value={linkFormData.name}
                    />
                    <TextInput
                      label="Picture URL"
                      onChange={(event) => setLinkFormData({ ...linkFormData, picture: event.currentTarget.value })}
                      size="md"
                      value={linkFormData.picture}
                    />
                    <Button
                      disabled={linkLoading || !linkFormData.providerId || !linkFormData.email || !linkFormData.name}
                      onClick={() => handleLinkProvider(selectedUser.id, linkingProvider, linkFormData)}
                      loading={linkLoading}
                      size="md"
                    >
                      Link {linkingProvider === 'facebook' ? 'Facebook' : 'Google'} Account
                    </Button>
                    {linkError ? (
                      <InlineAlert severity="error" title={linkError} />
                    ) : null}
                  </Stack>
                </SectionPanel>
              )}

              <CardTitle order={3}>Account Actions</CardTitle>
              <Group>
                {selectedUser.status !== 'disabled' ? (
                  <Button color="yellow" loading={actionLoading} onClick={() => handleDisableUser(selectedUser.id)} variant="light" size="md">
                    Disable Account
                  </Button>
                ) : (
                  <Button color="green" loading={actionLoading} onClick={() => handleEnableUser(selectedUser.id)} variant="light" size="md">
                    Enable Account
                  </Button>
                )}
                <Button color="red" loading={actionLoading} onClick={() => handleDeleteUser(selectedUser.id, selectedUser.email)} size="md">
                  Delete User Permanently
                </Button>
              </Group>
            </Stack>
          ) : null}
        </Modal>
        </Stack>
      </Container>
  )
}
