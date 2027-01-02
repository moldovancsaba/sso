/**
 * POST /api/oauth/authorization-requests/{id}/decision   body: {"decision":"approve"|"deny"}
 *
 * WHAT: Decides one server-stored authorization request, once. Session cookie and an allowed
 *       request origin required; same-origin only (no CORS headers).
 *   200 {"redirect_url": "..."}   built by the server from the registered redirect_uri
 *   400 {"error":"invalid_request"}                 decision not approve/deny, or the redirect
 *                                                   policy refused the registered redirect_uri
 *   400 {"error":"invalid_scope"|"invalid_client"|"unauthorized_client"|"invalid_request"}
 *                                                   re-validation failed on approve
 *   401 {"error":"login_required"}, 403 {"error":"wrong_user"} (or a refused origin),
 *   404 {"error":"request_not_found"}, 409 {"error":"request_used"}
 * WHY: security-embargo issue 3 — the page sends only the id and the decision.
 */
import { getAuthenticatedUser } from '../../../../../lib/unifiedAuth.mjs'
import { getAuthTime } from '../../../../../lib/publicSessions.mjs'
import { decideAuthorizationRequest } from '../../../../../lib/oauth/consentDecision.mjs'
import { validateRequestOrigin } from '../../../../../lib/middleware/csrf.mjs'
import logger from '../../../../../lib/logger.mjs'
import { apiRateLimiter } from '../../../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../../../lib/apiHelpers.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const originCheck = validateRequestOrigin(req, { requireHeader: true })
  if (!originCheck.valid) {
    return res.status(403).json({ error: 'origin_not_allowed' })
  }

  await applyRateLimiter(apiRateLimiter, req, res)
  if (res.writableEnded) return

  res.setHeader('Cache-Control', 'no-store')

  try {
    const auth = await getAuthenticatedUser(req, res)
    if (!auth?.user?.id) return res.status(401).json({ error: 'login_required' })

    const id = Array.isArray(req.query?.id) ? req.query.id[0] : req.query?.id
    const decision = req.body && typeof req.body === 'object' ? req.body.decision : undefined

    const result = await decideAuthorizationRequest({ id, decision, user: auth.user, authTime: await getAuthTime(req, auth.user.id) })
    return res.status(result.code).json(result.body)
  } catch (error) {
    logger.error('consent decision failed', { event: 'sso_consent_decision_error', error_class: error?.name || 'Error' })
    return res.status(500).json({ error: 'server_error' })
  }
}
