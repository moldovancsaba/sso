import { useCallback, useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import {
  Badge,
  BodyText,
  Button,
  CardTitle,
  Container,
  DataToolbar,
  GdsIcon,
  Group,
  InlineAlert,
  LabelText,
  MetadataText,
  Modal,
  SectionPanel,
  Select,
  SimpleGrid,
  Stack,
  StateBlock,
  TextInput,
} from '@sovereignsquad/gds-core/server'
import { ResponsiveDataView } from '@sovereignsquad/gds-admin/client'
import { fetchAdminJson, isAuthRedirectError, logoutAdmin } from '../../lib/adminAuthFlow.js'
import AdminPageHeader from '../../lib/AdminPageHeader.js'

function stateBadgeColor(state) {
  switch (state) {
    case 'completed':
      return 'green'
    case 'deleting':
      return 'blue'
    case 'needs_review':
    case 'partially_failed':
      return 'orange'
    case 'rejected':
      return 'red'
    case 'submitted':
    default:
      return 'gray'
  }
}

function formatDate(isoString) {
  if (!isoString) return '—'
  try {
    const date = new Date(isoString)
    return Number.isNaN(date.getTime()) ? String(isoString) : date.toLocaleString()
  } catch {
    return String(isoString)
  }
}

export default function AdminPrivacyErasurePage({ initialAdmin }) {
  const [admin, setAdmin] = useState(initialAdmin || null)
  const [cases, setCases] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterState, setFilterState] = useState('all')
  const [selectedCase, setSelectedCase] = useState(null)
  const [actionNotice, setActionNotice] = useState(null)
  const [submittingAction, setSubmittingAction] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [showRejectInput, setShowRejectInput] = useState(false)

  const handleLogout = async () => {
    try {
      await logoutAdmin()
    } catch (logoutError) {
      console.error('Logout error:', logoutError)
      setActionNotice({ type: 'error', message: 'Logout failed. Please try again.' })
    }
  }

  const loadData = useCallback(async () => {
    try {
      setLoading(true)
      const adminData = await fetchAdminJson('/api/admin/check-access')
      if (adminData?.user) {
        setAdmin(adminData.user)
      }

      const url = filterState && filterState !== 'all'
        ? `/api/internal/privacy/requests?limit=100&state=${encodeURIComponent(filterState)}`
        : '/api/internal/privacy/requests?limit=100'
      const response = await fetchAdminJson(url)
      setCases(Array.isArray(response?.cases) ? response.cases : [])
    } catch (error) {
      if (!isAuthRedirectError(error)) {
        setActionNotice({ type: 'error', message: error?.message || 'Could not load privacy erasure cases.' })
      }
    } finally {
      setLoading(false)
    }
  }, [filterState])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function handleApprove(requestId) {
    setSubmittingAction(true)
    setActionNotice(null)
    try {
      await fetchAdminJson(`/api/internal/privacy/requests/${requestId}/decision`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outcome: 'approved' }),
      })
      setActionNotice({ type: 'success', message: `Case ${requestId} approved successfully.` })
      setSelectedCase(null)
      await loadData()
    } catch (error) {
      setActionNotice({ type: 'error', message: error?.message || 'Failed to approve case.' })
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleReject(requestId) {
    if (!rejectReason.trim()) {
      setActionNotice({ type: 'error', message: 'A refusal reason is required to reject a case.' })
      return
    }
    setSubmittingAction(true)
    setActionNotice(null)
    try {
      await fetchAdminJson(`/api/internal/privacy/requests/${requestId}/decision`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outcome: 'rejected', refusalReason: rejectReason.trim() }),
      })
      setActionNotice({ type: 'success', message: `Case ${requestId} rejected.` })
      setShowRejectInput(false)
      setRejectReason('')
      setSelectedCase(null)
      await loadData()
    } catch (error) {
      setActionNotice({ type: 'error', message: error?.message || 'Failed to reject case.' })
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleResume(requestId) {
    setSubmittingAction(true)
    setActionNotice(null)
    try {
      await fetchAdminJson(`/api/internal/privacy/requests/${requestId}/resume`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reasonCode: 'operator_override' }),
      })
      setActionNotice({ type: 'success', message: `Coordinator resumed for case ${requestId}.` })
      setSelectedCase(null)
      await loadData()
    } catch (error) {
      setActionNotice({ type: 'error', message: error?.message || 'Failed to resume coordinator.' })
    } finally {
      setSubmittingAction(false)
    }
  }

  const filteredCases = cases.filter((c) => {
    if (!search.trim()) return true
    const term = search.trim().toLowerCase()
    return (
      (c.requestId && c.requestId.toLowerCase().includes(term)) ||
      (c.confirmationCode && c.confirmationCode.toLowerCase().includes(term)) ||
      (c.source && c.source.toLowerCase().includes(term))
    )
  })

  const tableColumns = [
    { key: 'requestId', label: 'Request ID', render: (row) => <BodyText><code>{row.requestId}</code></BodyText> },
    { key: 'source', label: 'Source', render: (row) => <BodyText>{row.source}</BodyText> },
    {
      key: 'state',
      label: 'State',
      render: (row) => <Badge color={stateBadgeColor(row.state)} size="sm">{row.state}</Badge>,
    },
    { key: 'createdAt', label: 'Created', render: (row) => <BodyText>{formatDate(row.createdAt)}</BodyText> },
    {
      key: 'decision',
      label: 'Decision',
      render: (row) => <BodyText>{row.decision?.outcome || 'pending'}</BodyText>,
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (row) => (
        <Button size="xs" variant="default" onClick={() => setSelectedCase(row)}>
          Details
        </Button>
      ),
    },
  ]

  return (
    <>
      <Head>
        <title>Privacy Erasure Console - Admin</title>
      </Head>
      <Container size="xl" py="lg">
        <Stack gap="lg">
          <AdminPageHeader
            description="Inspect, approve, monitor, and recover cross-product privacy erasure cases."
            title="Privacy Erasure Console"
            admin={admin}
            onLogout={handleLogout}
            actions={(
              <Button
                leftSection={<GdsIcon name="Refresh" size="sm" />}
                loading={loading}
                size="xs"
                variant="default"
                onClick={() => void loadData()}
              >
                Refresh
              </Button>
            )}
          />

          {actionNotice && (
            <InlineAlert
              onClose={() => setActionNotice(null)}
              severity={actionNotice.type === 'error' ? 'error' : 'success'}
              title={actionNotice.message}
            />
          )}

          <SectionPanel>
            <Stack gap="md">
              <Group align="flex-start" justify="space-between">
                <Stack gap={4}>
                  <CardTitle order={2}>
                    Erasure Filters
                  </CardTitle>
                  <MetadataText component="p">
                    Showing {filteredCases.length} of {cases.length} privacy cases.
                  </MetadataText>
                </Stack>
                <Badge variant="light">{filteredCases.length}</Badge>
              </Group>
              <DataToolbar />
              <Group gap="sm" wrap="wrap">
                <TextInput
                  aria-label="Search cases by ID or confirmation code"
                  placeholder="Search by Request ID..."
                  size="sm"
                  flex={1}
                  miw={200}
                  value={search}
                  onChange={(e) => setSearch(e.currentTarget.value)}
                />
                <Select
                  aria-label="Filter by case state"
                  data={[
                    { value: 'all', label: 'All states' },
                    { value: 'submitted', label: 'Submitted (pending decision)' },
                    { value: 'deleting', label: 'Deleting' },
                    { value: 'needs_review', label: 'Needs review' },
                    { value: 'partially_failed', label: 'Partially failed' },
                    { value: 'completed', label: 'Completed' },
                    { value: 'rejected', label: 'Rejected' },
                  ]}
                  size="sm"
                  value={filterState}
                  onChange={(value) => setFilterState(value)}
                  allowDeselect={false}
                />
              </Group>
            </Stack>
          </SectionPanel>

          {loading && cases.length === 0 ? (
            <StateBlock
              description="Fetching active privacy requests..."
              title="Loading cases"
              variant="loading"
            />
          ) : filteredCases.length === 0 ? (
            <StateBlock
              description="No privacy requests match the current filters."
              title="No cases found"
              variant="empty"
            />
          ) : (
            <SectionPanel>
              <ResponsiveDataView
                columns={tableColumns}
                data={filteredCases}
                keyField="requestId"
                renderCard={(row) => (
                  <SectionPanel key={row.requestId}>
                    <Stack gap="xs">
                      <Group justify="space-between">
                        <Badge color={stateBadgeColor(row.state)} size="sm">{row.state}</Badge>
                        <MetadataText component="p">{formatDate(row.createdAt)}</MetadataText>
                      </Group>
                      <LabelText component="p"><code>{row.requestId}</code></LabelText>
                      <Group gap="xs">
                        <MetadataText component="p">Source: {row.source}</MetadataText>
                        <MetadataText component="p">Decision: {row.decision?.outcome || 'pending'}</MetadataText>
                      </Group>
                      <Button fullWidth size="xs" variant="default" onClick={() => setSelectedCase(row)}>
                        View details
                      </Button>
                    </Stack>
                  </SectionPanel>
                )}
              />
            </SectionPanel>
          )}
        </Stack>
      </Container>

      <Modal
        opened={Boolean(selectedCase)}
        size="lg"
        title="Privacy Case Details"
        onClose={() => {
          setSelectedCase(null)
          setShowRejectInput(false)
          setRejectReason('')
        }}
      >
        {selectedCase && (
          <Stack gap="md">
            <SimpleGrid cols={2}>
              <div>
                <MetadataText component="p">Request ID</MetadataText>
                <LabelText component="p"><code>{selectedCase.requestId}</code></LabelText>
              </div>
              <div>
                <MetadataText component="p">State</MetadataText>
                <Badge color={stateBadgeColor(selectedCase.state)} size="sm">{selectedCase.state}</Badge>
              </div>
              <div>
                <MetadataText component="p">Source</MetadataText>
                <BodyText>{selectedCase.source}</BodyText>
              </div>
              <div>
                <MetadataText component="p">Confirmation Code</MetadataText>
                <BodyText><code>{selectedCase.confirmationCode || '—'}</code></BodyText>
              </div>
              <div>
                <MetadataText component="p">Created</MetadataText>
                <BodyText>{formatDate(selectedCase.createdAt)}</BodyText>
              </div>
              <div>
                <MetadataText component="p">Updated</MetadataText>
                <BodyText>{formatDate(selectedCase.updatedAt)}</BodyText>
              </div>
            </SimpleGrid>

            {selectedCase.decision && (
              <>
                <CardTitle order={3}>Decision</CardTitle>
                <SectionPanel>
                  <Stack gap={4}>
                    <Group justify="space-between">
                      <LabelText component="p">Outcome: {selectedCase.decision.outcome}</LabelText>
                      <MetadataText component="p">{formatDate(selectedCase.decision.decidedAt)}</MetadataText>
                    </Group>
                    {selectedCase.decision.decidedBy && (
                      <MetadataText component="p">Decided by: {selectedCase.decision.decidedBy}</MetadataText>
                    )}
                    {selectedCase.decision.refusalReason && (
                      <BodyText>Refusal reason: {selectedCase.decision.refusalReason}</BodyText>
                    )}
                  </Stack>
                </SectionPanel>
              </>
            )}

            {selectedCase.coordinator && (
              <>
                <CardTitle order={3}>Coordinator Fan-out</CardTitle>
                <SectionPanel>
                  <Stack gap="xs">
                    <Group justify="space-between">
                      <LabelText component="p">Status: {selectedCase.coordinator.status}</LabelText>
                      {selectedCase.coordinator.blocked && <Badge color="red" size="sm">Blocked</Badge>}
                    </Group>
                    {selectedCase.coordinator.activeReasonCode && (
                      <MetadataText component="p">Reason: {selectedCase.coordinator.activeReasonCode}</MetadataText>
                    )}
                    {Array.isArray(selectedCase.coordinator.downstreams) && selectedCase.coordinator.downstreams.length > 0 && (
                      <Stack gap={4} mt="xs">
                        <LabelText component="p">Downstream targets:</LabelText>
                        {selectedCase.coordinator.downstreams.map((d) => (
                          <Group key={d.target} justify="space-between">
                            <BodyText>{d.target}</BodyText>
                            <Group gap="xs">
                              <Badge size="xs" variant="light">{d.status}</Badge>
                              {d.attempts > 1 && <MetadataText component="p">({d.attempts} attempts)</MetadataText>}
                            </Group>
                          </Group>
                        ))}
                      </Stack>
                    )}
                  </Stack>
                </SectionPanel>
              </>
            )}

            {selectedCase.certificate && (
              <>
                <CardTitle order={3}>Deletion Certificate</CardTitle>
                <SectionPanel>
                  <Group justify="space-between">
                    <div>
                      <MetadataText component="p">Certificate ID</MetadataText>
                      <BodyText><code>{selectedCase.certificate.certificateId}</code></BodyText>
                    </div>
                    {selectedCase.certificate.downloadUrl && (
                      <Button
                        component="a"
                        download
                        href={selectedCase.certificate.downloadUrl}
                        size="xs"
                        variant="light"
                      >
                        Download PDF
                      </Button>
                    )}
                  </Group>
                </SectionPanel>
              </>
            )}

            

            <Group justify="flex-end" gap="sm">
              {selectedCase.state === 'submitted' && (
                <>
                  {!showRejectInput ? (
                    <>
                      <Button
                        color="red"
                        leftSection={<GdsIcon name="Close" size="sm" />}
                        loading={submittingAction}
                        size="sm"
                        variant="outline"
                        onClick={() => setShowRejectInput(true)}
                      >
                        Reject
                      </Button>
                      <Button
                        color="green"
                        leftSection={<GdsIcon name="Success" size="sm" />}
                        loading={submittingAction}
                        size="sm"
                        onClick={() => void handleApprove(selectedCase.requestId)}
                      >
                        Approve
                      </Button>
                    </>
                  ) : (
                    <Stack gap="xs" w="100%">
                      <TextInput
                        label="Refusal reason"
                        placeholder="e.g. Legal obligation to retain audit trail"
                        required
                        size="xs"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.currentTarget.value)}
                      />
                      <Group justify="flex-end" gap="xs">
                        <Button size="xs" variant="default" onClick={() => setShowRejectInput(false)}>
                          Cancel
                        </Button>
                        <Button
                          color="red"
                          loading={submittingAction}
                          size="xs"
                          onClick={() => void handleReject(selectedCase.requestId)}
                        >
                          Confirm rejection
                        </Button>
                      </Group>
                    </Stack>
                  )}
                </>
              )}

              {(selectedCase.coordinator?.blocked || selectedCase.coordinator?.status === 'needs_review') && (
                <Button
                  color="blue"
                  leftSection={<GdsIcon name="Play" size="sm" />}
                  loading={submittingAction}
                  size="sm"
                  onClick={() => void handleResume(selectedCase.requestId)}
                >
                  Resume coordinator
                </Button>
              )}

              <Button
                size="sm"
                variant="default"
                onClick={() => {
                  setSelectedCase(null)
                  setShowRejectInput(false)
                  setRejectReason('')
                }}
              >
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  )
}

export async function getServerSideProps(context) {
  const { resolveAdminIdentity } = await import('../../lib/auth.mjs')

  const identity = await resolveAdminIdentity(context.req)

  if (!identity) {
    return {
      redirect: {
        destination: '/admin?redirect=/admin/privacy-erasure',
        permanent: false,
      },
    }
  }

  return {
    props: {
      initialAdmin: {
        id: identity.user.id,
        email: identity.user.email,
        role: identity.user.role,
      },
    },
  }
}
