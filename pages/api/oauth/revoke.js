/**
 * OAuth2 Token Revocation Endpoint
 * 
 * POST /api/oauth/revoke - Revoke an access or refresh token
 * 
 * Allows clients to revoke tokens when they're no longer needed.
 * This is important for security (e.g., when user logs out).
 * 
 * Request Body:
 * - token: The token to revoke (access_token or refresh_token)
 * - token_type_hint: Optional hint about token type ("access_token" or "refresh_token")
 * - client_id: OAuth client ID
 * - client_secret: OAuth client secret (not for public clients, which have none)
 *
 * A client can end its own tokens only. Ending a refresh token also ends the other tokens of the
 * same sign-in. The answer is the same whether or not the token was known.
 */

import { getClient, verifyClient } from '../../../lib/oauth/clients.mjs'
import { revokeAccessToken, revokeRefreshToken } from '../../../lib/oauth/tokens.mjs'
import logger from '../../../lib/logger.mjs'
import { runCors } from '../../../lib/cors.mjs'

export default async function handler(req, res) {
  // Apply CORS
  if (runCors(req, res)) return

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const {
    token,
    client_id,
    client_secret,
  } = req.body

  // Validate required parameters
  if (!token || typeof token !== 'string') {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'token is required',
    })
  }

  if (!client_id || typeof client_id !== 'string') {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'client_id is required',
    })
  }

  try {
    // Authenticate client. A public client has no secret: it names itself, as at the token endpoint.
    const registered = await getClient(client_id)
    const isPublic = registered?.status === 'active' && registered.token_endpoint_auth_method === 'none'
    if (!isPublic && !client_secret) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'client_secret is required',
      })
    }
    if (!isPublic && !await verifyClient(client_id, client_secret)) {
      logger.warn('Token revocation: invalid client credentials', { client_id })
      return res.status(401).json({
        error: 'invalid_client',
        error_description: 'Invalid client credentials',
      })
    }

    // WHAT: The token itself shows its kind, so token_type_hint is not needed: an access token is a
    //       JWT of three parts, a refresh token is a plain hex value.
    if (token.split('.').length === 3) {
      await revokeAccessToken(token, { clientId: client_id })
    } else {
      await revokeRefreshToken(token, { clientId: client_id, reason: 'client_revocation' })
    }

    // Always return 200 OK (per OAuth2 spec, even if token wasn't found)
    return res.status(200).json({})

  } catch (error) {
    logger.error('Token revocation error', {
      error: error.message,
      client_id,
    })

    // WHAT: The token may still be valid, so the app is told to try again (RFC 7009 section 2.2.1).
    res.setHeader('Retry-After', '5')
    return res.status(503).json({ error: 'temporarily_unavailable' })
  }
}
