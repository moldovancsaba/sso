/**
 * GET /api/oauth/authorization-requests/{id}
 *
 * WHAT: What the consent page may show for one server-stored authorization request: the app's
 *       name, https logo and homepage from the client record, the scopes, the signed-in user's
 *       name and the expiry. Same-origin only (no CORS headers), session cookie required.
 *   200 ConsentView
 *   401 {"error":"login_required"}     no session
 *   403 {"error":"wrong_user"}         request bound to another user
 *   404 {"error":"request_not_found"}  unknown, expired, or the client is no longer active
 *   409 {"error":"request_used"}       already decided
 * WHY: security-embargo issue 3 — the consent page no longer renders anything from its URL.
 */
import { getAuthenticatedUser } from '../../../../lib/unifiedAuth.mjs'
import { getAuthorizationRequestForUser, STATUS_HTTP } from '../../../../lib/oauth/authorizationRequests.mjs'
import { buildConsentView } from '../../../../lib/oauth/consentDecision.mjs'
import logger from '../../../../lib/logger.mjs'
import { apiRateLimiter } from '../../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../../lib/apiHelpers.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  await applyRateLimiter(apiRateLimiter, req, res)
  if (res.writableEnded) return

  res.setHeader('Cache-Control', 'no-store')

  try {
    const auth = await getAuthenticatedUser(req, res)
    if (!auth?.user?.id) return res.status(401).json({ error: 'login_required' })

    const id = Array.isArray(req.query?.id) ? req.query.id[0] : req.query?.id
    const found = await getAuthorizationRequestForUser(id, auth.user.id)
    if (found.status !== 'ok') {
      const mapped = STATUS_HTTP[found.status]
      return res.status(mapped.code).json({ error: mapped.error })
    }

    const view = await buildConsentView(found.request, auth.user)
    if (!view) {
      logger.warn('consent view refused: client not active', { event: 'sso_consent_view_client_inactive', client_id: found.request.client_id })
      return res.status(404).json({ error: 'request_not_found' })
    }

    return res.status(200).json(view)
  } catch (error) {
    logger.error('consent view failed', { event: 'sso_consent_view_error', error_class: error?.name || 'Error' })
    return res.status(500).json({ error: 'server_error' })
  }
}
