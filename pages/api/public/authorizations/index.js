/**
 * pages/api/public/authorizations/index.js - List user's OAuth authorizations
 * WHAT: Returns all OAuth authorizations (connected services) for the logged-in user
 * WHY: Users need to see which services have access to their account
 */

import { getPublicUserFromRequest } from '../../../../lib/publicSessions.mjs'
import { listAuthorizedClients } from '../../../../lib/oauth/userRecords.mjs'
import logger from '../../../../lib/logger.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  try {
    // Get logged-in user
    const user = await getPublicUserFromRequest(req, res)
    
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' })
    }

    const authorizations = await listAuthorizedClients(user.id)

    logger.info('User authorizations listed', {
      event: 'list_authorizations',
      userId: user.id,
      count: authorizations.length
    })

    return res.status(200).json({
      authorizations
    })

  } catch (error) {
    logger.error('List authorizations error', {
      event: 'list_authorizations_error',
      error: error.message,
      stack: error.stack
    })

    return res.status(500).json({
      error: 'An unexpected error occurred'
    })
  }
}
