/**
 * The plain words the privacy admin page shows for an erasure case.
 *
 * WHAT: One label for every state, reason, product and step that erasureCases.mjs knows, and the
 *       actions the page offers in each state.
 * WHY: The page used states and actions of its own, so nobody could approve or reject a request.
 *      erasureCases.mjs is the truth; it cannot be imported in the browser (node:crypto, database),
 *      so privacy-erasure-case-words.test.mjs compares the two lists.
 */

export const CASE_STATE_LABELS = Object.freeze({
  received: 'New, identity not confirmed',
  verification_required: 'Waiting for proof of identity',
  resolving: 'Identity confirmed',
  awaiting_decision: 'Waiting for your decision',
  deleting: 'Deletion is running',
  partially_failed: 'Deletion has a problem',
  completed: 'Deleted',
  rejected: 'Rejected',
  retained_exception: 'Finished, some data kept',
})

export const CASE_STATE_COLORS = Object.freeze({
  received: 'gray',
  verification_required: 'gray',
  resolving: 'gray',
  awaiting_decision: 'orange',
  deleting: 'blue',
  partially_failed: 'red',
  completed: 'green',
  rejected: 'gray',
  retained_exception: 'green',
})

/** What the page offers in each state; every entry is an action validateDecisionAction accepts there. */
export const CASE_STATE_ACTIONS = Object.freeze({
  received: ['verify', 'reject'],
  verification_required: ['verify', 'reject'],
  resolving: ['ready_for_decision', 'reject'],
  awaiting_decision: ['approve', 'reject'],
  deleting: [],
  partially_failed: [],
  completed: [],
  rejected: [],
  retained_exception: [],
})

export const REASON_LABELS = Object.freeze({
  identity_unverified: 'We could not confirm who asks',
  duplicate_request: 'The same request was already made',
  not_applicable: 'The request does not apply',
  legal_retention: 'The law requires us to keep the data',
  technical_failure: 'Technical problem',
  other_approved: 'Another approved reason',
})

export const VERIFICATION_METHOD_LABELS = Object.freeze({
  authenticated_session: 'The person was signed in',
  email_control: 'The person confirmed the e-mail address',
  facebook_callback: 'Facebook sent the request',
  manual_document_check: 'I checked a document',
})

export const TARGET_LABELS = Object.freeze({
  sso: 'SSO account',
  camera: 'Camera photos',
  fanmass: 'Fanmass analysis',
  messmass: 'Messmass reports',
  camera_backup: 'Backup copies of the photos',
})

export const RECEIPT_LABELS = Object.freeze({
  pending: 'Not done yet',
  deleted: 'Deleted',
  not_found: 'Nothing to delete',
  retryable_failure: 'Failed, will be tried again',
  permanent_failure: 'Failed',
  retained_exception: 'Kept, with an approved reason',
})

export const SOURCE_LABELS = Object.freeze({
  participant: 'The person',
  facebook: 'Facebook',
  admin: 'An admin',
  camera: 'Camera',
})

const COORDINATOR_PROBLEMS = Object.freeze({
  camera_media_review_required: 'Camera found a photo that a person has to look at first.',
  camera_identity_ambiguous: 'Camera could not tell for certain which photos belong to this person.',
  fanmass_review_required: 'Fanmass found a photo that a person has to look at first.',
})

/**
 * coordinatorNote
 * WHAT: One sentence about where a running deletion stands, or null when there is nothing to add.
 */
export function coordinatorNote(coordinator) {
  if (!coordinator) return null
  if (coordinator.blocked) {
    return `The deletion has stopped and waits for an admin. ${COORDINATOR_PROBLEMS[coordinator.lastErrorCode] || 'An app reported a problem that has to be checked first.'}`
  }
  if (coordinator.status === 'retrying') return 'An app did not answer. The deletion tries again by itself.'
  if (coordinator.status === 'awaiting_backup_receipt') return 'The data is deleted in all apps. The case closes by itself when the backup copies have expired.'
  if (coordinator.status === 'completed') return null
  return 'The deletion is running by itself.'
}

/** The code the person was given: the request ID without dashes (see meta-data-deletion.js). */
export function confirmationCode(requestId) {
  return String(requestId || '').replaceAll('-', '').toLowerCase()
}
