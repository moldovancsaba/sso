/**
 * lib/oauth/consentDecision.mjs — consent view and decision for a server-stored request
 *
 * WHAT: Builds what the consent page may show (from the client record, never from the URL)
 *       and decides a stored authorization request: deny returns the registered redirect_uri
 *       with `error=access_denied`; approve re-validates, stores the consent with the validated
 *       client and scope, and mints the code with the stored nonce and PKCE values.
 * WHY: security-embargo issue 3. The browser sends only the request id and the decision; every
 *      URL the page navigates to is built here and checked by the redirect policy.
 *
 * Log events (never e-mail, code, state or nonce values):
 *   sso_consent_decision {client_id, decision, outcome}
 *   sso_consent_redirect_refused {client_id, reason}
 */
import { getClient } from './clients.mjs'
import { getScopeDetails, parseScopes, SCOPE_CATEGORIES } from './scopes.mjs'
import { validateAuthorizationRequest, checkInternalClientAccess } from './authorizationValidation.mjs'
import { createAuthorizationCode } from './codes.mjs'
import { consumeAuthorizationRequest, DECISIONS, STATUS_HTTP } from './authorizationRequests.mjs'
import { recordUserConsent } from './consents.mjs'
import { evaluateRedirect } from '../redirectPolicy.mjs'
import logger from '../logger.mjs'

const OUTCOME_BY_STATUS = { not_found: 'expired', expired: 'expired', used: 'used', wrong_user: 'wrong_user' }

/** Only an absolute https URL stored on the client record is ever shown or linked. */
export function httpsUrlOrNull(value) {
  if (typeof value !== 'string' || !value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

function withParams(base, params) {
  const url = new URL(base)
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, value)
  }
  return url.toString()
}

/**
 * buildSwitchAccountUrl
 * WHAT: A same-origin path that restarts this request through /api/oauth/authorize with
 *       prompt=login, so another account can sign in. authorize re-validates everything.
 */
export function buildSwitchAccountUrl(request) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: request.client_id,
    redirect_uri: request.redirect_uri,
    scope: request.scope,
    state: request.state,
  })
  if (request.nonce) params.set('nonce', request.nonce)
  if (request.code_challenge) {
    params.set('code_challenge', request.code_challenge)
    params.set('code_challenge_method', request.code_challenge_method || 'S256')
  }
  params.set('prompt', 'login')
  return `/api/oauth/authorize?${params.toString()}`
}

/**
 * buildConsentView
 * @returns {object|null} null when the client no longer exists or is not active
 */
export async function buildConsentView(request, user) {
  const client = await getClient(request.client_id)
  if (!client || client.status !== 'active') return null

  const known = getScopeDetails(request.scope)
  const knownIds = new Set(known.map((s) => s.id))
  const scopes = [
    ...known.map((s) => ({
      name: s.name,
      description: s.description,
      category: s.category || 'other',
      category_label: SCOPE_CATEGORIES[s.category] || SCOPE_CATEGORIES.other,
    })),
    // A validated scope is always known; this only keeps an unexpected id visible.
    ...parseScopes(request.scope).filter((id) => !knownIds.has(id)).map((id) => ({
      name: id, description: id, category: 'other', category_label: SCOPE_CATEGORIES.other,
    })),
  ]

  return {
    client: {
      name: typeof client.name === 'string' && client.name ? client.name : client.client_id,
      logo_uri: httpsUrlOrNull(client.logo_uri),
      homepage_uri: httpsUrlOrNull(client.homepage_uri),
    },
    scopes,
    user: { name: typeof user?.name === 'string' && user.name.trim() ? user.name.trim() : null },
    expires_at: new Date(request.expires_at).toISOString(),
    switch_account_url: buildSwitchAccountUrl(request),
  }
}

function logDecision(clientId, decision, outcome) {
  const level = outcome === 'ok' ? 'info' : 'warn'
  logger[level]('consent decision', { event: 'sso_consent_decision', client_id: clientId || undefined, decision, outcome })
}

/**
 * Second check on the stored redirect_uri (it was exact-matched against the client at authorize
 * time). Checked without the query we add, so a long client `state` cannot push it over the
 * policy's length limit.
 */
async function checkedRedirect(request, params) {
  const policy = await evaluateRedirect(request.redirect_uri, { surface: 'oauth_consent', fallback: '/account' })
  if (!policy.allowed) {
    logger.warn('consent redirect refused', { event: 'sso_consent_redirect_refused', client_id: request.client_id, reason: policy.reason || 'refused' })
    return null
  }
  try {
    return withParams(request.redirect_uri, params)
  } catch {
    logger.warn('consent redirect refused', { event: 'sso_consent_redirect_refused', client_id: request.client_id, reason: 'invalid_url' })
    return null
  }
}

const INVALID_REQUEST = { code: 400, body: { error: 'invalid_request' } }

/**
 * decideAuthorizationRequest
 * @returns {Promise<{code: number, body: object}>}
 */
export async function decideAuthorizationRequest({ id, decision, user, authTime = null, now = new Date() }) {
  if (!DECISIONS.includes(decision)) return INVALID_REQUEST

  const consumed = await consumeAuthorizationRequest(id, user.id, decision, now)
  if (consumed.status !== 'ok') {
    logDecision(null, decision, OUTCOME_BY_STATUS[consumed.status] || 'invalid')
    const mapped = STATUS_HTTP[consumed.status]
    return { code: mapped.code, body: { error: mapped.error } }
  }
  const request = consumed.request

  if (decision === 'deny') {
    const redirectUrl = await checkedRedirect(request, { error: 'access_denied', state: request.state })
    if (!redirectUrl) {
      logDecision(request.client_id, decision, 'invalid')
      return INVALID_REQUEST
    }
    logDecision(request.client_id, decision, 'ok')
    return { code: 200, body: { redirect_url: redirectUrl } }
  }

  const validation = await validateAuthorizationRequest({
    client_id: request.client_id,
    redirect_uri: request.redirect_uri,
    scope: request.scope,
    code_challenge: request.code_challenge || undefined,
    code_challenge_method: request.code_challenge_method || undefined,
  })
  if (!validation.valid) {
    logDecision(request.client_id, decision, 'invalid')
    return { code: 400, body: { error: validation.error } }
  }
  const { client, finalScope } = validation

  const access = await checkInternalClientAccess(client, user.id)
  if (!access.allowed) {
    const redirectUrl = await checkedRedirect(request, { error: access.error, state: request.state })
    logDecision(client.client_id, decision, 'invalid')
    return redirectUrl ? { code: 200, body: { redirect_url: redirectUrl } } : INVALID_REQUEST
  }

  // Checked before anything is written, so a refused target stores no consent and no code.
  const policy = await evaluateRedirect(request.redirect_uri, { surface: 'oauth_consent', fallback: '/account' })
  if (!policy.allowed) {
    logger.warn('consent redirect refused', { event: 'sso_consent_redirect_refused', client_id: client.client_id, reason: policy.reason || 'refused' })
    logDecision(client.client_id, decision, 'invalid')
    return INVALID_REQUEST
  }

  await recordUserConsent(user.id, client.client_id, finalScope, now)

  const code = await createAuthorizationCode({
    client_id: client.client_id,
    user_id: user.id,
    redirect_uri: request.redirect_uri,
    scope: finalScope,
    nonce: request.nonce || undefined,
    code_challenge: request.code_challenge || undefined,
    code_challenge_method: request.code_challenge ? (request.code_challenge_method || 'S256') : undefined,
    auth_time: authTime,
  })

  logDecision(client.client_id, decision, 'ok')
  return { code: 200, body: { redirect_url: withParams(request.redirect_uri, { code, state: request.state }) } }
}
