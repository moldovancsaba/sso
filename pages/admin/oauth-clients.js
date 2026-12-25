import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Code,
  Container,
  CopyButton,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core'
import {
  IconAlertCircle,
  IconCircleCheck,
  IconCopy,
  IconLogout,
  IconPlus,
} from '@tabler/icons-react'
import { ResponsiveDataView } from '@sovereignsquad/gds-admin/client'
import { PageHeader } from '@sovereignsquad/gds-admin/server'
import { isMachineOnly } from '../../lib/oauth/grantTypes.mjs'
import { fetchAdminJson, isAuthRedirectError, logoutAdmin } from '../../lib/adminAuthFlow.js'

const adminNavItems = [
  { href: '/admin/dashboard', label: 'Dashboard' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/activity', label: 'Activity' },
  { href: '/admin/oauth-clients', label: 'Clients' },
]

function initialClientForm() {
  return {
    name: '',
    description: '',
    redirect_uris: '',
    allowed_scopes: 'openid profile email offline_access',
    homepage_uri: '',
    logo_uri: '',
    token_endpoint_auth_method: 'client_secret_post',
    require_pkce: false,
    preserve_initiating_origin: false,
    grant_types: ['authorization_code', 'refresh_token'],
  }
}

const GRANT_TYPE_OPTIONS = [
  { value: 'authorization_code', label: 'Authorization Code', description: 'User login via SSO (browser redirect).' },
  { value: 'refresh_token', label: 'Refresh Token', description: 'Allow renewing an authorization_code session without re-login.' },
  { value: 'client_credentials', label: 'Client Credentials', description: 'Service-to-service calls with no user — the caller authenticates as itself using its own client_secret. Not available to public (PKCE-only) clients, which hold no secret.' },
]

function toggleGrantType(current, value, checked) {
  if (checked) {
    return current.includes(value) ? current : [...current, value]
  }
  return current.filter((grantType) => grantType !== value)
}

function isErrorMessage(message) {
  return message.includes('Error') || message.includes('Failed') || message.includes('Invalid')
}

function ClientActions({ admin, client, onDelete, onEdit, onRegenerateSecret, onToggleStatus }) {
  if (admin?.role !== 'admin') return null

  return (
    <Group gap="xs" wrap="wrap">
      <Button onClick={() => onEdit(client)} size="compact-sm" variant="default">
        Edit
      </Button>
      <Button onClick={() => onRegenerateSecret(client.client_id, client.name)} size="compact-sm" variant="default">
        Regenerate Secret
      </Button>
      <Button onClick={() => onToggleStatus(client.client_id, client.status)} size="compact-sm" variant="default">
        {client.status === 'active' ? 'Suspend' : 'Activate'}
      </Button>
      <Button color="red" onClick={() => onDelete(client.client_id, client.name)} size="compact-sm">
        Delete
      </Button>
    </Group>
  )
}

function ClientForm({ formData, loading, onChange, onSubmit, submitLabel, onCancel, creating = false }) {
  return (
    <Stack component="form" gap="md" onSubmit={onSubmit}>
      <TextInput
        label="Client Name"
        onChange={(event) => onChange('name', event.currentTarget.value)}
        placeholder="e.g., Narimato"
        required
        value={formData.name}
      />

      <TextInput
        label="Description"
        onChange={(event) => onChange('description', event.currentTarget.value)}
        placeholder="Brief description of the application"
        value={formData.description}
      />

      <Textarea
        autosize
        label="Redirect URIs"
        minRows={4}
        onChange={(event) => onChange('redirect_uris', event.currentTarget.value)}
        placeholder={'https://example.com/auth/callback\nhttps://example.com/api/oauth/callback'}
        required={!isMachineOnly(formData.grant_types)}
        value={formData.redirect_uris}
      />

      <TextInput
        label="Allowed Scopes"
        onChange={(event) => onChange('allowed_scopes', event.currentTarget.value)}
        placeholder="openid profile email read:cards write:cards"
        value={formData.allowed_scopes}
      />

      <TextInput
        label="Homepage URL"
        onChange={(event) => onChange('homepage_uri', event.currentTarget.value)}
        placeholder="https://example.com"
        type="url"
        value={formData.homepage_uri}
      />

      <TextInput
        label="Logo URL"
        onChange={(event) => onChange('logo_uri', event.currentTarget.value)}
        placeholder="https://example.com/logo.png"
        type="url"
        value={formData.logo_uri}
      />

      {creating && (
        <Checkbox
          label="Public native or browser client"
          description="Use authorization code with PKCE. The app does not store a client secret."
          checked={formData.token_endpoint_auth_method === 'none'}
          onChange={(event) => onChange('token_endpoint_auth_method', event.currentTarget.checked ? 'none' : 'client_secret_post')}
        />
      )}
      <Checkbox
        disabled={formData.token_endpoint_auth_method === 'none'}
        checked={formData.require_pkce}
        description="Enable this for public clients such as SPAs or mobile apps."
        label="Require PKCE"
        onChange={(event) => onChange('require_pkce', event.currentTarget.checked)}
      />

      <Checkbox
        checked={formData.preserve_initiating_origin}
        description="For one application served on several domains. Returns the user to whichever registered domain they started on, instead of the one the application hardcoded into redirect_uri. Only ever redirects to a URI already registered above, on the same path. Requires redirect URIs on at least two different origins."
        label="Preserve initiating origin"
        onChange={(event) => onChange('preserve_initiating_origin', event.currentTarget.checked)}
      />

      <Stack gap="xs">
        <Text fw={600} size="sm">Grant Types</Text>
        {GRANT_TYPE_OPTIONS.map((option) => (
          <Checkbox
            key={option.value}
            disabled={formData.token_endpoint_auth_method === 'none' && option.value === 'client_credentials'}
            checked={formData.grant_types.includes(option.value)}
            description={option.description}
            label={option.label}
            onChange={(event) =>
              onChange('grant_types', toggleGrantType(formData.grant_types, option.value, event.currentTarget.checked))
            }
          />
        ))}
      </Stack>

      <Group justify="flex-end">
        {onCancel ? (
          <Button onClick={onCancel} type="button" variant="default">
            Cancel
          </Button>
        ) : null}
        <Button loading={loading} type="submit">
          {submitLabel}
        </Button>
      </Group>
    </Stack>
  )
}

export default function OAuthClientsPage() {
  const router = useRouter()
  const [admin, setAdmin] = useState(null)
  const [clients, setClients] = useState([])
  const [editingClientId, setEditingClientId] = useState(null)
  const [formData, setFormData] = useState(initialClientForm())
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [newClientSecret, setNewClientSecret] = useState(null)
  const [showCreateForm, setShowCreateForm] = useState(false)

  const loadClients = useCallback(async () => {
    const data = await fetchAdminJson('/api/admin/oauth-clients')
    setClients(data.clients || [])
  }, [])

  const initializePage = useCallback(async () => {
    try {
      setLoading(true)
      const sessionData = await fetchAdminJson('/api/admin/session')
      setAdmin(sessionData?.user || null)
      await loadClients()
    } catch (e) {
      if (!isAuthRedirectError(e)) {
        console.error('Session check error:', e)
        setMessage(e.message || 'Failed to load OAuth clients')
      }
    } finally {
      setLoading(false)
    }
  }, [loadClients])

  useEffect(() => {
    initializePage()
  }, [initializePage])

  function updateForm(key, value) {
    setFormData((current) => {
      if (key === 'token_endpoint_auth_method' && value === 'none') {
        return { ...current, token_endpoint_auth_method: value, require_pkce: true,
          grant_types: ['authorization_code'] }
      }
      return { ...current, [key]: value }
    })
  }

  function resetEditorState() {
    setEditingClientId(null)
    setShowCreateForm(false)
    setFormData(initialClientForm())
  }

  function parseFormPayload() {
    const redirectUris = formData.redirect_uris
      .split(/[\n,]/)
      .map((uri) => uri.trim())
      .filter(Boolean)

    if (redirectUris.length === 0 && !isMachineOnly(formData.grant_types)) {
      throw new Error('At least one redirect URI is required')
    }

    for (const uri of redirectUris) {
      try {
        new URL(uri)
      } catch {
        throw new Error(`Invalid redirect URI: "${uri}"`)
      }
    }

    return {
      name: formData.name.trim(),
      description: formData.description.trim(),
      redirect_uris: redirectUris,
      allowed_scopes: formData.allowed_scopes
        .split(/\s+/)
        .map((scope) => scope.trim())
        .filter(Boolean),
      homepage_uri: formData.homepage_uri.trim() || null,
      logo_uri: formData.logo_uri.trim() || null,
      ...(!editingClientId && { token_endpoint_auth_method: formData.token_endpoint_auth_method }),
      require_pkce: formData.require_pkce,
      preserve_initiating_origin: formData.preserve_initiating_origin,
      grant_types: formData.grant_types,
    }
  }

  async function handleCreateClient(event) {
    event.preventDefault()
    setLoading(true)
    setMessage('')
    setNewClientSecret(null)

    try {
      const data = await fetchAdminJson('/api/admin/oauth-clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parseFormPayload()),
      })
      const publicClient = formData.token_endpoint_auth_method === 'none'
      setNewClientSecret(publicClient ? null : data.client_secret)
      setMessage(publicClient ? 'Public client created. Copy its client ID for your app.' : 'Client created successfully. Save the secret now.')
      resetEditorState()
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setMessage(err.message || 'Failed to create client')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleUpdateClient(event) {
    event.preventDefault()
    setLoading(true)
    setMessage('')

    try {
      await fetchAdminJson(`/api/admin/oauth-clients/${editingClientId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parseFormPayload()),
      })
      setMessage('Client updated successfully.')
      resetEditorState()
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setMessage(err.message || 'Failed to update client')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleDeleteClient(clientId, clientName) {
    if (!confirm(`Are you sure you want to delete "${clientName}"? This will invalidate all tokens.`)) {
      return
    }

    try {
      setLoading(true)
      await fetchAdminJson(`/api/admin/oauth-clients/${clientId}`, {
        method: 'DELETE',
      })
      setMessage(`Client "${clientName}" deleted successfully.`)
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setMessage(err.message || 'Failed to delete client')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleToggleStatus(clientId, currentStatus) {
    const newStatus = currentStatus === 'active' ? 'suspended' : 'active'

    try {
      setLoading(true)
      await fetchAdminJson(`/api/admin/oauth-clients/${clientId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      })
      setMessage(`Client status updated to ${newStatus}.`)
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setMessage(err.message || 'Failed to update client status')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleRegenerateSecret(clientId, clientName) {
    if (!confirm(`Regenerate secret for "${clientName}"? The old secret will stop working immediately.`)) {
      return
    }

    try {
      setLoading(true)
      setMessage('')
      const data = await fetchAdminJson(`/api/admin/oauth-clients/${clientId}/regenerate-secret`, {
        method: 'POST',
      })
      setNewClientSecret(data.client_secret)
      setMessage(`Secret regenerated for "${clientName}". Save it now.`)
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setMessage(err.message || 'Failed to regenerate secret')
      }
    } finally {
      setLoading(false)
    }
  }

  function handleStartEdit(client) {
    setEditingClientId(client.client_id)
    setFormData({
      name: client.name,
      description: client.description || '',
      redirect_uris: client.redirect_uris.join('\n'),
      allowed_scopes: client.allowed_scopes.join(' '),
      homepage_uri: client.homepage_uri || '',
      logo_uri: client.logo_uri || '',
      token_endpoint_auth_method: client.token_endpoint_auth_method || 'client_secret_post',
      require_pkce: client.require_pkce || false,
      preserve_initiating_origin: client.preserve_initiating_origin || false,
      grant_types: client.grant_types && client.grant_types.length > 0
        ? client.grant_types
        : ['authorization_code', 'refresh_token'],
    })
    setShowCreateForm(false)
  }

  async function handleLogout() {
    try {
      await logoutAdmin()
    } catch (logoutError) {
      console.error('Logout error:', logoutError)
      setMessage('Logout failed. Please try again.')
    }
  }

  if (!admin && !loading) {
    return (
      <Container py="xl" size="xl">
        <Stack gap="lg">
          <Paper p="lg">
            <Stack gap="md">
              <PageHeader
                description="Admin login is required for OAuth client management."
                title="OAuth Clients"
              />
              <Group gap="sm" wrap="wrap">
                {adminNavItems.map((item) => (
                  <Button
                    key={item.href}
                    component={Link}
                    href={item.href}
                    variant={router.pathname === item.href ? 'filled' : 'default'}
                  >
                    {item.label}
                  </Button>
                ))}
              </Group>
            </Stack>
          </Paper>
          <Alert color="red" icon={<IconAlertCircle size={18} />}>
            Please log in to access OAuth client management.
          </Alert>
        </Stack>
      </Container>
    )
  }

  return (
    <Container py="xl" size="xl">
      <Stack gap="lg">
        <Paper p="lg">
          <Stack gap="md">
            <PageHeader
              description="Create, rotate, suspend, and inspect OAuth client applications."
              primaryAction={(
                <ActionIcon
                  aria-label="Logout"
                  color="gray"
                  onClick={handleLogout}
                  variant="default"
                >
                  <IconLogout size={18} />
                </ActionIcon>
              )}
              secondaryActions={(
                <Group gap="sm" justify="flex-end" wrap="wrap">
                  <Text c="dimmed" size="sm">
                    {admin?.email} ({admin?.role})
                  </Text>
                  {admin?.role === 'admin' ? (
                    <Button
                      leftSection={<IconPlus size={18} />}
                      onClick={() => {
                        setEditingClientId(null)
                        setFormData(initialClientForm())
                        setShowCreateForm((current) => !current)
                      }}
                    >
                      {showCreateForm ? 'Close Create Form' : 'New Client'}
                    </Button>
                  ) : null}
                </Group>
              )}
              title="OAuth Clients"
            />
            <Group gap="sm" wrap="wrap">
              {adminNavItems.map((item) => (
                <Button
                  key={item.href}
                  component={Link}
                  href={item.href}
                  variant={router.pathname === item.href ? 'filled' : 'default'}
                >
                  {item.label}
                </Button>
              ))}
            </Group>
          </Stack>
        </Paper>

      {message ? (
        <Alert
          color={isErrorMessage(message) ? 'red' : 'blue'}
          icon={isErrorMessage(message) ? <IconAlertCircle size={18} /> : <IconCircleCheck size={18} />}
        >
          {message}
        </Alert>
      ) : null}

      {newClientSecret ? (
        <Alert color="yellow" title="Save client secret now">
          <Stack gap="sm">
            <Text size="sm">This secret will not be shown again.</Text>
            <Group align="center" wrap="nowrap">
              <Code block style={{ flex: 1, whiteSpace: 'pre-wrap' }}>
                {newClientSecret}
              </Code>
              <CopyButton value={newClientSecret}>
                {({ copied, copy }) => (
                  <Button leftSection={<IconCopy size={18} />} onClick={copy} variant="default">
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                )}
              </CopyButton>
            </Group>
            <Group justify="flex-end">
              <Button onClick={() => setNewClientSecret(null)} variant="default">
                I&apos;ve saved it
              </Button>
            </Group>
          </Stack>
        </Alert>
      ) : null}

      <Modal
        onClose={resetEditorState}
        opened={Boolean(editingClientId)}
        size="lg"
        title="Edit OAuth Client"
      >
        <ClientForm
          formData={formData}
          loading={loading}
          onCancel={resetEditorState}
          onChange={updateForm}
          onSubmit={handleUpdateClient}
          submitLabel="Update Client"
        />
      </Modal>

      {showCreateForm && admin?.role === 'admin' ? (
        <Paper p="lg">
          <Stack gap="md">
            <Title order={2}>Create OAuth Client</Title>
            <ClientForm
              formData={formData}
              loading={loading}
              onCancel={() => setShowCreateForm(false)}
              onChange={updateForm}
              onSubmit={handleCreateClient}
              creating
              submitLabel="Create Client"
            />
          </Stack>
        </Paper>
      ) : null}

      <Card>
        <Stack gap="md">
          <Group justify="space-between">
            <Title order={2}>Registered Clients</Title>
            <Badge variant="light">{clients.length}</Badge>
          </Group>

          <ResponsiveDataView
            columns={[
              {
                key: 'name',
                label: 'Client',
                render: (client) => (
                  <Stack gap={4}>
                    <Text fw={700}>{client.name}</Text>
                    {client.description ? (
                      <Text c="dimmed" size="sm">
                        {client.description}
                      </Text>
                    ) : null}
                  </Stack>
                ),
              },
              {
                // The card layout (ClientCardContent) surfaces the client_id, but
                // the desktop table did not — leaving no way to read or copy a
                // client's id on desktop, which is exactly what an integrator
                // needs to configure a downstream app's SSO_CLIENT_ID.
                key: 'client_id',
                label: 'Client ID',
                render: (client) => (
                  <Group align="center" gap="xs" wrap="nowrap">
                    <Code>{client.client_id}</Code>
                    <CopyButton value={client.client_id}>
                      {({ copied, copy }) => (
                        <ActionIcon
                          aria-label="Copy client ID"
                          color={copied ? 'teal' : 'gray'}
                          onClick={copy}
                          variant="subtle"
                        >
                          <IconCopy size={16} />
                        </ActionIcon>
                      )}
                    </CopyButton>
                  </Group>
                ),
              },
              {
                key: 'status',
                label: 'Status',
                render: (client) => (
                  <Group gap="xs">
                    <Badge color={client.status === 'active' ? 'green' : 'yellow'}>
                      {client.status}
                    </Badge>
                    <Badge color={client.require_pkce ? 'blue' : 'gray'} variant="light">
                      {client.require_pkce ? 'PKCE Required' : 'PKCE Optional'}
                    </Badge>
                    {(client.grant_types || []).includes('client_credentials') ? (
                      <Badge color="violet" variant="light">
                        Client Credentials
                      </Badge>
                    ) : null}
                    {client.preserve_initiating_origin ? (
                      <Badge color="teal" variant="light">
                        Multi-domain
                      </Badge>
                    ) : null}
                  </Group>
                ),
              },
              {
                key: 'allowed_scopes',
                label: 'Scopes',
                render: (client) => (
                  <Group gap="xs">
                    {client.allowed_scopes.map((scope) => (
                      <Badge key={scope} variant="light">
                        {scope}
                      </Badge>
                    ))}
                  </Group>
                ),
              },
              {
                key: 'updated_at',
                label: 'Updated',
                render: (client) => new Date(client.updated_at).toLocaleDateString(),
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (client) => (
                  <ClientActions
                    admin={admin}
                    client={client}
                    onDelete={handleDeleteClient}
                    onEdit={handleStartEdit}
                    onRegenerateSecret={handleRegenerateSecret}
                    onToggleStatus={handleToggleStatus}
                  />
                ),
              },
            ]}
            data={clients}
            emptyDescription="Create an OAuth client to register the first integrated application."
            emptyTitle="No OAuth clients registered"
            getRowKey={(client) => client.client_id}
            loading={loading}
            renderCard={(client) => (
              <Paper key={client.client_id} p="lg">
                <ClientCardContent
                  admin={admin}
                  client={client}
                  handleDeleteClient={handleDeleteClient}
                  handleRegenerateSecret={handleRegenerateSecret}
                  handleStartEdit={handleStartEdit}
                  handleToggleStatus={handleToggleStatus}
                />
              </Paper>
            )}
          />
        </Stack>
      </Card>
      </Stack>
    </Container>
  )
}

function ClientCardContent({
  admin,
  client,
  handleDeleteClient,
  handleRegenerateSecret,
  handleStartEdit,
  handleToggleStatus,
}) {
  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Text fw={700} size="lg">
            {client.name}
          </Text>
          {client.description ? (
            <Text c="dimmed" size="sm">
              {client.description}
            </Text>
          ) : null}
          <Group gap="xs">
            <Badge color={client.status === 'active' ? 'green' : 'yellow'}>
              {client.status}
            </Badge>
            <Badge color={client.require_pkce ? 'blue' : 'gray'} variant="light">
              {client.require_pkce ? 'PKCE Required' : 'PKCE Optional'}
            </Badge>
            {(client.grant_types || []).includes('client_credentials') ? (
              <Badge color="violet" variant="light">
                Client Credentials
              </Badge>
            ) : null}
            {client.preserve_initiating_origin ? (
              <Badge color="teal" variant="light">
                Multi-domain
              </Badge>
            ) : null}
          </Group>
        </Stack>

        <ClientActions
          admin={admin}
          client={client}
          onDelete={handleDeleteClient}
          onEdit={handleStartEdit}
          onRegenerateSecret={handleRegenerateSecret}
          onToggleStatus={handleToggleStatus}
        />
      </Group>

      <div>
        <Text fw={600} size="sm">Client ID</Text>
        <Group align="center" wrap="nowrap">
          <Code block style={{ flex: 1, whiteSpace: 'pre-wrap' }}>
            {client.client_id}
          </Code>
          <CopyButton value={client.client_id}>
            {({ copied, copy }) => (
              <Button leftSection={<IconCopy size={18} />} onClick={copy} variant="default">
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
          </CopyButton>
        </Group>
      </div>

      <div>
        <Text fw={600} size="sm">Redirect URIs</Text>
        <Stack gap={4} mt="xs">
          {client.redirect_uris.map((uri) => (
            <Code key={uri} block>{uri}</Code>
          ))}
        </Stack>
      </div>

      <div>
        <Text fw={600} size="sm">Allowed Scopes</Text>
        <Group gap="xs" mt="xs">
          {client.allowed_scopes.map((scope) => (
            <Badge key={scope} variant="light">
              {scope}
            </Badge>
          ))}
        </Group>
      </div>

      <Group c="dimmed" gap="md">
        <Text size="sm">Created: {new Date(client.created_at).toLocaleDateString()}</Text>
        <Text size="sm">Updated: {new Date(client.updated_at).toLocaleDateString()}</Text>
      </Group>
    </Stack>
  )
}
