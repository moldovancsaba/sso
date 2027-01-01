import { jest } from '@jest/globals'

// The case rules are the real ones; only the database is not needed here.
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: jest.fn() }))

const server = await import('../lib/privacy/erasureCases.mjs')
const words = await import('../lib/privacy/erasureCaseWords.mjs')

const sorted = (values) => [...values].sort()

describe('the privacy admin page speaks the server\'s words', () => {
  test.each([
    ['states', server.ERASURE_CASE_STATES, words.CASE_STATE_LABELS],
    ['state colours', server.ERASURE_CASE_STATES, words.CASE_STATE_COLORS],
    ['actions per state', server.ERASURE_CASE_STATES, words.CASE_STATE_ACTIONS],
    ['reasons', server.REASON_CODES, words.REASON_LABELS],
    ['identity checks', server.VERIFICATION_METHODS, words.VERIFICATION_METHOD_LABELS],
    ['products', server.ERASURE_TARGETS, words.TARGET_LABELS],
    ['receipts', server.ERASURE_RECEIPT_STATUSES, words.RECEIPT_LABELS],
  ])('%s', (_name, serverValues, labels) => {
    expect(sorted(Object.keys(labels))).toEqual(sorted(serverValues))
  })

  test('every button the page offers is an action the server accepts in that state', () => {
    for (const [state, actions] of Object.entries(words.CASE_STATE_ACTIONS)) {
      for (const action of actions) {
        const body = { action, reasonCode: 'duplicate_request', method: 'facebook_callback' }
        expect(server.validateDecisionAction({ state }, body).state).not.toBe(state)
      }
    }
  })

  test('a case waiting for a decision can be approved and rejected', () => {
    expect(words.CASE_STATE_ACTIONS.awaiting_decision).toEqual(['approve', 'reject'])
  })

  test('a stopped deletion is explained without codes', () => {
    const note = words.coordinatorNote({ blocked: true, status: 'needs_review', lastErrorCode: 'integration_http_400' })
    expect(note).toMatch(/waits for an admin/)
    expect(note).not.toMatch(/_/)
  })
})
