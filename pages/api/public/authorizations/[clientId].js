/**
 * pages/api/public/authorizations/[clientId].js - Revoke OAuth authorization
 * WHAT: Ends the user's consent and refresh tokens for one app. Access tokens the app already
 *       holds run out by themselves.
 * WHY: Users need to revoke access for services they no longer want connected
 */

import { getPublicUserFromRequest } from '../../../../lib/publicSessions.mjs'
import { revokeClientForUser } from '../../../../lib/oauth/userRecords.mjs'
import logger from '../../../../lib/logger.mjs'
import { validateRequestOrigin } from '../../../../lib/middleware/csrf.mjs'

export default async function handler(req, res) {
  if (req.method !== 'DELETE') {
    res.setHeader('Allow', 'DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const originCheck = validateRequestOrigin(req)
  if (!originCheck.valid) {
    return res.status(403).json({ error: 'Request origin not allowed' })
  }

  try {
    // Get logged-in user
    const user = await getPublicUserFromRequest(req, res)
    
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' })
    }

    const { clientId } = req.query
    if (typeof clientId !== 'string' || !clientId || clientId.includes('$')) {
      return res.status(400).json({ error: 'A client id is required' })
    }

    const { consentRevoked, refreshTokens } = await revokeClientForUser(user.id, clientId)
    if (!consentRevoked) {
      return res.status(404).json({ error: 'Authorization not found' })
    }

    logger.info('User revoked authorization', {
      event: 'revoke_authorization',
      userId: user.id,
      clientId
    })

    return res.status(200).json({
      success: true,
      refreshTokensRevoked: refreshTokens
    })

  } catch (error) {
    logger.error('Revoke authorization error', {
      event: 'revoke_authorization_error',
      error: error.message,
      stack: error.stack
    })

    return res.status(500).json({
      error: 'An unexpected error occurred'
    })
  }
}
