/**
 * OAuth2 Consent Storage Endpoint
 * 
 * POST /api/oauth/consent - Store user consent decision
 * 
 * Stores the user's decision to grant or deny access to a client application.
 *
 * WHAT: `approved: true` is stored only for an active client and a scope that client may
 *       request (`400 invalid_client` / `400 invalid_scope` otherwise, logged as
 *       `sso_consent_write_rejected`). The stored client id and scope are the validated ones.
 * WHY: The consent page now decides through POST /api/oauth/authorization-requests/{id}/decision;
 *      this endpoint stays for pages cached before that change and used to upsert a consent row
 *      for any client_id/scope the browser sent (security-embargo issue 3).
 */

import { getAuthenticatedUser } from '../../../lib/unifiedAuth.mjs'
import { validateConsentInput, recordUserConsent } from '../../../lib/oauth/consents.mjs'
import logger from '../../../lib/logger.mjs'
import { runCors } from '../../../lib/cors.mjs'
import { validateRequestOrigin } from '../../../lib/middleware/csrf.mjs'

export default async function handler(req, res) {
  // Apply CORS
  if (runCors(req, res)) return

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const originCheck = validateRequestOrigin(req, { requireHeader: true })
  if (!originCheck.valid) {
    return res.status(403).json({ error: 'Request origin not allowed' })
  }

  // WHAT: Authenticate user (admin or public)
  // WHY: OAuth consent should work for both user types
  const auth = await getAuthenticatedUser(req, res)
  
  if (!auth) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  
  const user = auth.user

  const { client_id, scope, approved } = req.body || {}

  if (!client_id || !scope) {
    return res.status(400).json({ error: 'client_id and scope are required' })
  }

  try {
    if (approved) {
      const check = await validateConsentInput(client_id, scope)
      if (!check.valid) {
        logger.warn('consent write rejected', { event: 'sso_consent_write_rejected', reason: check.error })
        return res.status(400).json({ error: check.error })
      }

      await recordUserConsent(user.id, check.clientId, check.scope)

      logger.info('User consent granted', {
        user_id: user.id,
        client_id: check.clientId,
        scope: check.scope,
      })

      return res.status(200).json({ success: true })
    } else {
      // User denied - optionally store denial
      logger.info('User consent denied', {
        user_id: user.id,
        client_id,
        scope,
      })

      return res.status(200).json({ success: true, denied: true })
    }
  } catch (error) {
    logger.error('Failed to store consent', {
      error: error.message,
      user_id: user.id,
      client_id,
    })

    return res.status(500).json({ error: 'Internal server error' })
  }
}
