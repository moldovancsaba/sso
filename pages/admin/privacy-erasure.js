import { useCallback, useEffect, useState } from 'react'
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
import { useGdsConfirm, useGdsToasts } from '@sovereignsquad/gds-core/client'
import { ResponsiveDataView } from '@sovereignsquad/gds-admin/client'
import { fetchAdminJson, isAuthRedirectError, logoutAdmin } from '../../lib/adminAuthFlow.js'
import AdminPageHeader from '../../lib/AdminPageHeader.js'
import { useFreshAdminSignIn } from '../../lib/useFreshAdminSignIn.js'
import {
  CASE_STATE_ACTIONS,
  CASE_STATE_COLORS,
  CASE_STATE_LABELS,
  REASON_LABELS,
  RECEIPT_LABELS,
  SOURCE_LABELS,
  TARGET_LABELS,
  VERIFICATION_METHOD_LABELS,
  confirmationCode,
  coordinatorNote,
} from '../../lib/privacy/erasureCaseWords.mjs'

// The most the server sends in one answer.
const PAGE_SIZE = 100

const options = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }))

// WHAT: The steps that need one choice before they are sent.
const CHOICE_STEPS = {
  verify: { label: 'How was the identity confirmed?', data: options(VERIFICATION_METHOD_LABELS), button: 'Save' },
  reject: { label: 'Reason for the rejection', data: options(REASON_LABELS), button: 'Reject request', color: 'red' },
  resume: { label: 'Why can the deletion go on?', data: options(REASON_LABELS), button: 'Continue deletion' },
}

function formatDate(isoString) {
  if (!isoString) return '-'
  const date = new Date(isoString)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString()
}

function isOverdue(row) {
  return CASE_STATE_ACTIONS[row.state]?.length > 0 && new Date(row.dueAt) < new Date()
}

function StateBadge({ row }) {
  const { state } = row
  // The server keeps the state "deleting" while a stopped deletion waits for an admin.
  if (row.coordinator?.blocked) return <Badge color="red" size="sm">Deletion has stopped</Badge>
  return <Badge color={CASE_STATE_COLORS[state] || 'gray'} size="sm">{CASE_STATE_LABELS[state] || state}</Badge>
}

function Fact({ label, children }) {
  return (
    <div>
      <MetadataText component="p">{label}</MetadataText>
      <BodyText>{children}</BodyText>
    </div>
  )
}

export default function AdminPrivacyErasurePage({ initialAdmin }) {
  const { confirm } = useGdsConfirm()
  const { notifyActionComplete, notifyError } = useGdsToasts()
  const ensureFreshSignIn = useFreshAdminSignIn()
  const [admin, setAdmin] = useState(initialAdmin || null)
  const [cases, setCases] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [filterState, setFilterState] = useState('all')
  const [selectedCase, setSelectedCase] = useState(null)
  const [step, setStep] = useState(null)
  const [choice, setChoice] = useState(null)
  const [stepError, setStepError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleLogout = async () => {
    try {
      await logoutAdmin()
    } catch (logoutError) {
      console.error('Logout error:', logoutError)
      notifyError({ title: 'You are still signed in', message: 'The sign-out did not work. Please try again.' })
    }
  }

  const loadCases = useCallback(async (skip = 0) => {
    try {
      setLoading(true)
      setLoadError('')
      const adminData = await fetchAdminJson('/api/admin/check-access')
      if (adminData?.user) {
        setAdmin(adminData.user)
      }

      const params = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) })
      if (filterState !== 'all') params.set('state', filterState)
      const response = await fetchAdminJson(`/api/internal/privacy/requests?${params}`)
      const rows = Array.isArray(response?.cases) ? response.cases : []
      setCases((current) => {
        if (!skip) return rows
        const known = new Set(current.map((row) => row.requestId))
        return [...current, ...rows.filter((row) => !known.has(row.requestId))]
      })
      setTotal(response?.pagination?.total || rows.length)
    } catch (error) {
      if (!isAuthRedirectError(error)) {
        setLoadError('The deletion requests could not be loaded. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }, [filterState])

  useEffect(() => {
    void loadCases()
  }, [loadCases])

  function openStep(nextStep) {
    setStep(nextStep)
    setChoice(null)
    setStepError('')
  }

  function openCase(row) {
    setSelectedCase(row)
    openStep(null)
  }

  // WHAT: Sends one decision and shows the case as the server now has it.
  async function send(path, method, body, doneTitle) {
    setSubmitting(true)
    setStepError('')
    try {
      const data = await fetchAdminJson(`/api/internal/privacy/requests/${selectedCase.requestId}/${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      notifyActionComplete({ title: doneTitle })
      setSelectedCase(data.case)
      openStep(null)
      await loadCases()
    } catch (error) {
      if (!isAuthRedirectError(error)) {
        setStepError(error?.data?.error_description || 'That did not work. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function startStep(nextStep) {
    setStepError('')
    if (!await ensureFreshSignIn()) return
    if (nextStep in CHOICE_STEPS) {
      openStep(nextStep)
      return
    }
    if (nextStep === 'ready_for_decision') {
      await send('decision', 'PATCH', { action: nextStep }, 'You can decide now')
      return
    }
    const confirmed = await confirm({
      title: 'Approve and delete?',
      message: "This deletes the person's photos in all apps and their SSO account. It cannot be undone.",
      confirmLabel: 'Approve and delete',
      danger: true,
    })
    if (confirmed) await send('decision', 'PATCH', { action: 'approve' }, 'Approved. The deletion starts by itself.')
  }

  async function submitChoice() {
    if (step === 'verify') await send('decision', 'PATCH', { action: 'verify', method: choice }, 'Identity confirmed')
    if (step === 'reject') await send('decision', 'PATCH', { action: 'reject', reasonCode: choice }, 'Request rejected')
    if (step === 'resume') await send('resume', 'POST', { reasonCode: choice }, 'The deletion goes on')
  }

  const term = search.trim().toLowerCase()
  const filteredCases = cases.filter((row) => (
    !term || row.requestId.toLowerCase().includes(term) || confirmationCode(row.requestId).includes(term)
  ))
  const hasMore = total > cases.length

  const actions = CASE_STATE_ACTIONS[selectedCase?.state] || []
  const choiceStep = CHOICE_STEPS[step]
  const note = coordinatorNote(selectedCase?.coordinator)
  const finished = ['completed', 'retained_exception'].includes(selectedCase?.state)

  const dueText = (row) => (
    <>
      {formatDate(row.dueAt)}
      {isOverdue(row) ? <> <Badge color="red" size="sm">Late</Badge></> : null}
    </>
  )

  const tableColumns = [
    { key: 'state', label: 'Status', render: (row) => <StateBadge row={row} /> },
    { key: 'dueAt', label: 'Answer due', render: (row) => <BodyText>{dueText(row)}</BodyText> },
    { key: 'createdAt', label: 'Received', render: (row) => <BodyText>{formatDate(row.createdAt)}</BodyText> },
    { key: 'source', label: 'Sent by', render: (row) => <BodyText>{SOURCE_LABELS[row.source] || row.source}</BodyText> },
    { key: 'requestId', label: 'Confirmation code', render: (row) => <BodyText><code>{confirmationCode(row.requestId)}</code></BodyText> },
    {
      key: 'actions',
      label: 'Actions',
      render: (row) => (
        <Button size="md" variant="default" onClick={() => openCase(row)}>
          Details
        </Button>
      ),
    },
  ]

  return (
    <>
      <Container size="xl" py="lg">
        <Stack gap="lg">
          <AdminPageHeader
            description="People who asked us to delete their data. Decide, and follow the deletion in every app."
            title="Deletion requests"
            admin={admin}
            onLogout={handleLogout}
            actions={(
              <Button
                leftSection={<GdsIcon name="Refresh" size="sm" />}
                loading={loading}
                size="md"
                variant="default"
                onClick={() => void loadCases()}
              >
                Refresh
              </Button>
            )}
          />

          {loadError ? <InlineAlert severity="error" title={loadError} /> : null}

          <SectionPanel
            action={<Badge variant="light">{total}</Badge>}
            divided={false}
            title="Find a request"
            titleOrder={2}
          >
            <Stack gap="md">
              <DataToolbar />
              <Group gap="sm" wrap="wrap">
                <TextInput
                  aria-label="Search by confirmation code"
                  placeholder="Confirmation code..."
                  size="md"
                  flex={1}
                  miw="var(--gds-layout-field-min-width)"
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                />
                <Select
                  aria-label="Filter by status"
                  data={[{ value: 'all', label: 'All requests' }, ...options(CASE_STATE_LABELS)]}
                  size="md"
                  value={filterState}
                  onChange={(value) => setFilterState(value)}
                  allowDeselect={false}
                />
              </Group>
            </Stack>
          </SectionPanel>

          {loading && cases.length === 0 ? (
            <StateBlock
              description="Fetching the deletion requests."
              title="Loading requests"
              variant="loading"
            />
          ) : filteredCases.length === 0 && !loadError ? (
            <StateBlock
              description={hasMore
                ? `No match in the ${cases.length} requests shown. There are ${total} in all: load more below.`
                : 'No deletion request matches your search and filter.'}
              title="No requests found"
              variant="empty"
            />
          ) : (
            <SectionPanel>
              <ResponsiveDataView
                columns={tableColumns}
                data={filteredCases}
                getRowKey={(row) => row.requestId}
                renderCard={(row) => (
                  <SectionPanel key={row.requestId}>
                    <Stack gap="xs">
                      <Group>
                        <StateBadge row={row} />
                      </Group>
                      <BodyText>Answer due: {dueText(row)}</BodyText>
                      <MetadataText component="p">Received: {formatDate(row.createdAt)}</MetadataText>
                      <MetadataText component="p">Sent by: {SOURCE_LABELS[row.source] || row.source}</MetadataText>
                      <MetadataText component="p">Code: <code>{confirmationCode(row.requestId)}</code></MetadataText>
                      <Button fullWidth size="md" variant="default" onClick={() => openCase(row)}>
                        Details
                      </Button>
                    </Stack>
                  </SectionPanel>
                )}
              />
            </SectionPanel>
          )}

          {hasMore ? (
            <Stack align="center" gap="xs">
              <MetadataText component="p">
                Showing {cases.length} of {total} requests. The search looks only at the ones shown.
              </MetadataText>
              <Button loading={loading} onClick={() => void loadCases(cases.length)} size="md" variant="default">
                Load more
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Container>

      <Modal
        opened={Boolean(selectedCase)}
        size="lg"
        title="Deletion request"
        onClose={() => openCase(null)}
      >
        {selectedCase && (
          <Stack gap="md">
            <Group>
              <StateBadge row={selectedCase} />
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Fact label="Answer due">{dueText(selectedCase)}</Fact>
              <Fact label="Received">{formatDate(selectedCase.createdAt)}</Fact>
              <Fact label="Sent by">{SOURCE_LABELS[selectedCase.source] || selectedCase.source}</Fact>
              <Fact label="Last change">{formatDate(selectedCase.updatedAt)}</Fact>
              <Fact label="Confirmation code"><code>{confirmationCode(selectedCase.requestId)}</code></Fact>
              {selectedCase.verification ? (
                <Fact label="Identity">
                  {VERIFICATION_METHOD_LABELS[selectedCase.verification.method] || 'Confirmed'}
                </Fact>
              ) : null}
              {selectedCase.decision ? (
                <Fact label="Decision">
                  {selectedCase.decision.outcome === 'approved' ? 'Approved' : 'Rejected'}, {formatDate(selectedCase.decision.decidedAt)}
                  {selectedCase.decision.reasonCode ? `. ${REASON_LABELS[selectedCase.decision.reasonCode]}` : ''}
                </Fact>
              ) : null}
            </SimpleGrid>

            {selectedCase.decision?.outcome === 'approved' ? (
              <>
                <CardTitle order={3}>Deletion in each app</CardTitle>
                <SectionPanel>
                  <Stack gap="xs">
                    {note ? <BodyText>{note}</BodyText> : null}
                    {Object.entries(selectedCase.targets || {}).map(([target, receipt]) => (
                      <Group key={target} justify="space-between" wrap="nowrap">
                        <BodyText>{TARGET_LABELS[target] || target}</BodyText>
                        <LabelText component="p" ta="right">{RECEIPT_LABELS[receipt.status] || receipt.status}</LabelText>
                      </Group>
                    ))}
                  </Stack>
                </SectionPanel>
              </>
            ) : null}

            {finished && ['facebook', 'participant'].includes(selectedCase.source) ? (
              <Button
                component="a"
                download
                href={`/api/public/privacy/deletion-certificate?confirmation_code=${confirmationCode(selectedCase.requestId)}`}
                size="md"
                variant="light"
              >
                Download the deletion record (PDF)
              </Button>
            ) : null}

            {choiceStep ? (
              <Select
                data={choiceStep.data}
                label={choiceStep.label}
                onChange={setChoice}
                placeholder="Choose one"
                size="md"
                value={choice}
                allowDeselect={false}
              />
            ) : null}

            {stepError ? <InlineAlert severity="error" title={stepError} /> : null}

            <Group justify="flex-end" gap="sm">
              {choiceStep ? (
                <>
                  <Button disabled={submitting} size="md" variant="default" onClick={() => openStep(null)}>
                    Cancel
                  </Button>
                  <Button
                    color={choiceStep.color}
                    disabled={!choice}
                    loading={submitting}
                    size="md"
                    onClick={() => void submitChoice()}
                  >
                    {choiceStep.button}
                  </Button>
                </>
              ) : (
                <>
                  <Button size="md" variant="default" onClick={() => openCase(null)}>
                    Close
                  </Button>
                  {selectedCase.coordinator?.blocked ? (
                    <Button loading={submitting} size="md" onClick={() => void startStep('resume')}>
                      Continue deletion
                    </Button>
                  ) : null}
                  {actions.includes('reject') ? (
                    <Button color="red" loading={submitting} size="md" variant="outline" onClick={() => void startStep('reject')}>
                      Reject
                    </Button>
                  ) : null}
                  {actions.includes('verify') ? (
                    <Button loading={submitting} size="md" onClick={() => void startStep('verify')}>
                      Confirm identity
                    </Button>
                  ) : null}
                  {actions.includes('ready_for_decision') ? (
                    <Button loading={submitting} size="md" onClick={() => void startStep('ready_for_decision')}>
                      Go to the decision
                    </Button>
                  ) : null}
                  {actions.includes('approve') ? (
                    <Button loading={submitting} size="md" onClick={() => void startStep('approve')}>
                      Approve
                    </Button>
                  ) : null}
                </>
              )}
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  )
}

export async function getServerSideProps(context) {
  const { resolveAdminIdentity } = await import('../../lib/auth.mjs')

  const identity = await resolveAdminIdentity(context.req, context.res)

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
