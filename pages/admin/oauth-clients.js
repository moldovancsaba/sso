import { useCallback, useEffect, useState } from 'react'
import {
  ActionIcon,
  Badge,
  BodyText,
  Button,
  CardTitle,
  Checkbox,
  Container,
  GdsIcon,
  Group,
  InlineAlert,
  LabelText,
  MetadataText,
  Modal,
  SectionPanel,
  Stack,
  StatusBadge,
} from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock, useGdsConfirm, useGdsToasts } from '@sovereignsquad/gds-core/client'
import {
  AdminCrudForm,
  AdminFormSection,
  AdminTextInput,
  AdminTextarea,
  ResponsiveDataView,
} from '@sovereignsquad/gds-admin/client'
import { isMachineOnly } from '../../lib/oauth/grantTypes.mjs'
import { ADMIN_CLIENT_ID, fetchAdminJson, isAuthRedirectError, logoutAdmin } from '../../lib/adminAuthFlow.js'
import AdminPageHeader from '../../lib/AdminPageHeader.js'
import { useFreshAdminSignIn } from '../../lib/useFreshAdminSignIn.js'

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

function ClientActions({ admin, client, onDelete, onEdit, onRegenerateSecret, onToggleStatus }) {
  if (admin?.role !== 'admin') return null
  // The server refuses both for the app these pages sign in with.
  const isAdminApp = client.client_id === ADMIN_CLIENT_ID

  return (
    <Group gap="xs" wrap="wrap">
      <Button onClick={() => onEdit(client)} size="md" variant="default">
        Edit
      </Button>
      <Button onClick={() => onRegenerateSecret(client.client_id, client.name)} size="md" variant="default">
        Regenerate Secret
      </Button>
      {isAdminApp && client.status === 'active' ? null : (
        <Button onClick={() => onToggleStatus(client)} size="md" variant="default">
          {client.status === 'active' ? 'Suspend' : 'Activate'}
        </Button>
      )}
      {isAdminApp ? null : (
        <Button color="red" onClick={() => onDelete(client.client_id, client.name)} size="md">
          Delete
        </Button>
      )}
    </Group>
  )
}

function ClientForm({ ariaLabel, error, formData, loading, onChange, onSubmit, submitAction, onCancel, creating = false, title }) {
  const publicClient = formData.token_endpoint_auth_method === 'none'
  return (
    <AdminCrudForm
      actions={{
        submitting: loading,
        submitAction: { action: submitAction, size: 'md' },
        cancelAction: onCancel ? { action: 'cancel', onClick: onCancel, size: 'md' } : undefined,
      }}
      ariaLabel={ariaLabel}
      onSubmit={onSubmit}
      status={error ? { state: 'error', title: error } : undefined}
      title={title}
    >
      <AdminTextInput
        label="Client Name"
        name="name"
        onChange={(value) => onChange('name', value)}
        placeholder="e.g., Narimato"
        required
        size="md"
        value={formData.name}
      />

      <AdminTextInput
        label="Description"
        name="description"
        onChange={(value) => onChange('description', value)}
        placeholder="Brief description of the application"
        size="md"
        value={formData.description}
      />

      <AdminTextarea
        autosize
        label="Redirect URIs"
        minRows={4}
        name="redirect_uris"
        onChange={(value) => onChange('redirect_uris', value)}
        placeholder={'https://example.com/auth/callback\nhttps://example.com/api/oauth/callback'}
        required={!isMachineOnly(formData.grant_types)}
        size="md"
        value={formData.redirect_uris}
      />

      <AdminTextInput
        label="Allowed Scopes"
        name="allowed_scopes"
        onChange={(value) => onChange('allowed_scopes', value)}
        placeholder="openid profile email read:cards write:cards"
        size="md"
        value={formData.allowed_scopes}
      />

      <AdminTextInput
        label="Homepage URL"
        name="homepage_uri"
        onChange={(value) => onChange('homepage_uri', value)}
        placeholder="https://example.com"
        size="md"
        type="url"
        value={formData.homepage_uri}
      />

      <AdminTextInput
        label="Logo URL"
        name="logo_uri"
        onChange={(value) => onChange('logo_uri', value)}
        placeholder="https://example.com/logo.png"
        size="md"
        type="url"
        value={formData.logo_uri}
      />

      {creating && (
        <Checkbox
          checked={publicClient}
          description="Use authorization code with PKCE. The app does not store a client secret."
          label="Public native or browser client"
          name="public_client"
          onChange={(event) => onChange('token_endpoint_auth_method', event.currentTarget.checked ? 'none' : 'client_secret_post')}
        />
      )}
      <Checkbox
        checked={publicClient || formData.require_pkce}
        description={publicClient ? 'Always on for a public client.' : 'The app must use PKCE with S256.'}
        disabled={publicClient}
        label="Require PKCE"
        name="require_pkce"
        onChange={(event) => onChange('require_pkce', event.currentTarget.checked)}
      />

      <Checkbox
        checked={formData.preserve_initiating_origin}
        description="For one application served on several domains. Returns the user to whichever registered domain they started on, instead of the one the application hardcoded into redirect_uri. Only ever redirects to a URI already registered above, on the same path. Requires redirect URIs on at least two different origins."
        label="Preserve initiating origin"
        name="preserve_initiating_origin"
        onChange={(event) => onChange('preserve_initiating_origin', event.currentTarget.checked)}
      />

      <AdminFormSection title="Grant Types" withDivider={false}>
        {GRANT_TYPE_OPTIONS.map((option) => (
          <Checkbox
            key={option.value}
            checked={formData.grant_types.includes(option.value)}
            description={option.description}
            disabled={publicClient && option.value === 'client_credentials'}
            label={option.label}
            name={`grant_type_${option.value}`}
            onChange={(event) => onChange('grant_types', toggleGrantType(formData.grant_types, option.value, event.currentTarget.checked))}
          />
        ))}
      </AdminFormSection>
    </AdminCrudForm>
  )
}

export default function OAuthClientsPage() {
  const { confirm, confirmDestructive } = useGdsConfirm()
  const { notifyActionComplete, notifyError } = useGdsToasts()
  const ensureFreshSignIn = useFreshAdminSignIn()
  const [admin, setAdmin] = useState(null)
  const [clients, setClients] = useState([])
  const [editingClientId, setEditingClientId] = useState(null)
  const [formData, setFormData] = useState(initialClientForm())
  const [loading, setLoading] = useState(true)
  const [formError, setFormError] = useState('')
  const [loadError, setLoadError] = useState('')
  // The form as it was opened, to know whether closing it would throw something away.
  const [openedForm, setOpenedForm] = useState(null)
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
        setLoadError(e.message || 'The app list could not be loaded.')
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
    setFormError('')
  }

  async function closeEditor() {
    const changed = JSON.stringify(formData) !== JSON.stringify(openedForm)
    if (changed && !await confirm({
      title: 'Close without saving?',
      message: 'What you typed will be lost.',
      confirmLabel: 'Close without saving',
      cancelLabel: 'Keep editing',
      danger: true,
    })) return false
    resetEditorState()
    return true
  }

  async function openCreateForm() {
    if (!await ensureFreshSignIn()) return
    const blank = initialClientForm()
    setEditingClientId(null)
    setFormData(blank)
    setOpenedForm(blank)
    setFormError('')
    setShowCreateForm(true)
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
    setFormError('')
    setNewClientSecret(null)

    try {
      const data = await fetchAdminJson('/api/admin/oauth-clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parseFormPayload()),
      })
      const publicClient = formData.token_endpoint_auth_method === 'none'
      setNewClientSecret(publicClient ? null : data.client_secret)
      notifyActionComplete({
        title: 'App created',
        message: publicClient ? 'Copy its client ID for your app.' : 'Save the secret now.',
      })
      resetEditorState()
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setFormError(err.message || 'The app was not created. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleUpdateClient(event) {
    event.preventDefault()
    setLoading(true)
    setFormError('')

    try {
      await fetchAdminJson(`/api/admin/oauth-clients/${editingClientId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parseFormPayload()),
      })
      notifyActionComplete({ title: 'App saved' })
      resetEditorState()
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        setFormError(err.message || 'The app was not saved. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleDeleteClient(clientId, clientName) {
    const confirmed = await confirmDestructive({
      title: 'Delete OAuth client',
      message: 'Every token issued to this client stops working.',
      targetName: clientName,
    })
    if (!confirmed) {
      return
    }

    try {
      setLoading(true)
      await fetchAdminJson(`/api/admin/oauth-clients/${clientId}`, {
        method: 'DELETE',
      })
      notifyActionComplete({ title: `${clientName} deleted` })
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: `${clientName} not deleted`, message: err.message })
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleToggleStatus(client) {
    const suspend = client.status === 'active'
    if (suspend && !await confirm({
      title: 'Suspend this app?',
      message: 'Nobody can sign in to it until you activate it again.',
      targetName: client.name,
      confirmLabel: 'Suspend',
      danger: true,
    })) return

    try {
      setLoading(true)
      await fetchAdminJson(`/api/admin/oauth-clients/${client.client_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: suspend ? 'suspended' : 'active' }),
      })
      notifyActionComplete({ title: suspend ? `${client.name} suspended` : `${client.name} activated` })
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: suspend ? `${client.name} not suspended` : `${client.name} not activated`, message: err.message })
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleRegenerateSecret(clientId, clientName) {
    const confirmed = await confirm({
      title: 'Regenerate client secret',
      message: 'The old secret stops working immediately.',
      targetName: clientName,
      confirmAction: 'confirm',
      danger: true,
    })
    if (!confirmed) {
      return
    }

    try {
      setLoading(true)
      const data = await fetchAdminJson(`/api/admin/oauth-clients/${clientId}/regenerate-secret`, {
        method: 'POST',
      })
      setNewClientSecret(data.client_secret)
      await loadClients()
    } catch (err) {
      if (!isAuthRedirectError(err)) {
        notifyError({ title: `The secret of ${clientName} is unchanged`, message: err.message })
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleStartEdit(client) {
    if (showCreateForm && !await closeEditor()) return
    if (!await ensureFreshSignIn()) return
    const form = {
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
    }
    setEditingClientId(client.client_id)
    setFormData(form)
    setOpenedForm(form)
    setFormError('')
    setShowCreateForm(false)
  }

  async function handleCopyClientId(clientId) {
    try {
      await navigator.clipboard.writeText(clientId)
      notifyActionComplete({ title: 'Client ID copied' })
    } catch {
      notifyError({ title: 'Client ID not copied', message: 'Select the ID and copy it by hand.' })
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

  if (!admin && !loading) {
    return (
      <Container py="xl" size="xl">
        <Stack gap="lg">
          <AdminPageHeader
            description="Admin login is required for OAuth client management."
            title="OAuth Clients"
          />
          <InlineAlert severity="error" title="Please log in to access OAuth client management." />
        </Stack>
      </Container>
    )
  }

  return (
    <Container py="xl" size="xl">
      <Stack gap="lg">
        <AdminPageHeader
          description="Create, rotate, suspend, and inspect OAuth client applications."
          title="OAuth Clients"
          admin={admin}
          onLogout={handleLogout}
          actions={admin?.role === 'admin' ? (
              <Button
                leftSection={<GdsIcon name="Add" size="md" />}
                onClick={() => void (showCreateForm ? closeEditor() : openCreateForm())}
                size="md"
              >
                {showCreateForm ? 'Close Create Form' : 'New Client'}
              </Button>
            ) : null}
        />

      {loadError ? (
        <InlineAlert severity="error" title={loadError} />
      ) : null}

      {/* Shown once only, so a tap outside or Escape must not throw it away. */}
      <Modal
        closeOnClickOutside={false}
        closeOnEscape={false}
        onClose={() => setNewClientSecret(null)}
        opened={Boolean(newClientSecret)}
        size="lg"
        title="Save this client secret now"
        withCloseButton={false}
      >
        <Stack gap="md">
          <BodyText>It will not be shown again. The app needs it to sign users in.</BodyText>
          <DocsCodeBlock code={newClientSecret || ''} title="Client secret" />
          <Group justify="flex-end">
            <Button onClick={() => setNewClientSecret(null)} size="md">
              I&apos;ve saved it
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* A tap beside this long form must not throw the typing away; X and Cancel ask first. */}
      <Modal
        closeOnClickOutside={false}
        closeOnEscape={false}
        onClose={() => void closeEditor()}
        opened={Boolean(editingClientId)}
        size="lg"
        title="Edit OAuth Client"
      >
        <ClientForm
          ariaLabel="Edit OAuth Client"
          error={formError}
          formData={formData}
          loading={loading}
          onCancel={() => void closeEditor()}
          onChange={updateForm}
          onSubmit={handleUpdateClient}
          submitAction="save"
        />
      </Modal>

      {showCreateForm && admin?.role === 'admin' ? (
        <SectionPanel>
          <ClientForm
            error={formError}
            formData={formData}
            loading={loading}
            onCancel={() => void closeEditor()}
            onChange={updateForm}
            onSubmit={handleCreateClient}
            creating
            submitAction="add"
            title="Create OAuth Client"
          />
        </SectionPanel>
      ) : null}

      <SectionPanel
        action={<Badge variant="light">{clients.length}</Badge>}
        divided={false}
        title="Registered Clients"
        titleOrder={2}
      >
        <Stack gap="md">
          <ResponsiveDataView
            columns={[
              {
                key: 'name',
                label: 'Client',
                render: (client) => (
                  <Stack gap="var(--gds-space-2xs)">
                    <LabelText component="p">{client.name}</LabelText>
                    {client.description ? (
                      <MetadataText component="p">
                        {client.description}
                      </MetadataText>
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
                    <code>{client.client_id}</code>
                    <ActionIcon aria-label="Copy client ID" onClick={() => handleCopyClientId(client.client_id)} size="xl" variant="default">
                      <GdsIcon name="Copy" size="sm" />
                    </ActionIcon>
                  </Group>
                ),
              },
              {
                key: 'status',
                label: 'Status',
                render: (client) => (
                  <Group gap="xs">
                    <StatusBadge status={client.status === 'active' ? 'success' : 'warning'}>
                      {client.status}
                    </StatusBadge>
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
              <SectionPanel key={client.client_id}>
                <ClientCardContent
                  admin={admin}
                  client={client}
                  handleDeleteClient={handleDeleteClient}
                  handleRegenerateSecret={handleRegenerateSecret}
                  handleStartEdit={handleStartEdit}
                  handleToggleStatus={handleToggleStatus}
                />
              </SectionPanel>
            )}
          />
        </Stack>
      </SectionPanel>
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
  const [showDetails, setShowDetails] = useState(false)
  const detailsId = `client-details-${client.client_id}`

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Stack gap="var(--gds-space-2xs)">
          <CardTitle order={3}>
            {client.name}
          </CardTitle>
          {client.description ? (
            <MetadataText component="p">
              {client.description}
            </MetadataText>
          ) : null}
          <Group gap="xs">
            <StatusBadge status={client.status === 'active' ? 'success' : 'warning'}>
              {client.status}
            </StatusBadge>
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

      <Button
        aria-controls={showDetails ? detailsId : undefined}
        aria-expanded={showDetails}
        fullWidth
        onClick={() => setShowDetails((current) => !current)}
        size="md"
        variant="subtle"
      >
        {showDetails ? 'Hide details' : 'Show details'}
      </Button>

      {showDetails ? (
      <Stack gap="md" id={detailsId}>
      <DocsCodeBlock code={client.client_id} title="Client ID" />

      <div>
        <LabelText component="p">Redirect URIs</LabelText>
        <Stack gap="var(--gds-space-2xs)" mt="xs">
          {client.redirect_uris.map((uri) => (
            <DocsCodeBlock key={uri} code={uri} />
          ))}
        </Stack>
      </div>

      <div>
        <LabelText component="p">Allowed Scopes</LabelText>
        <Group gap="xs" mt="xs">
          {client.allowed_scopes.map((scope) => (
            <Badge key={scope} variant="light">
              {scope}
            </Badge>
          ))}
        </Group>
      </div>

      <Group c="dimmed" gap="md">
        <BodyText>Created: {new Date(client.created_at).toLocaleDateString()}</BodyText>
        <BodyText>Updated: {new Date(client.updated_at).toLocaleDateString()}</BodyText>
      </Group>
      </Stack>
      ) : null}
    </Stack>
  )
}
