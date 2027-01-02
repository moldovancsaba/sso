/**
 * OAuth2 Token Endpoint
 * 
 * POST /api/oauth/token - Exchange authorization code or refresh token for access token
 * 
 * This is the core endpoint where clients exchange authorization codes for tokens.
 * 
 * Supported Grant Types:
 * - authorization_code: Exchange authorization code for tokens (first time)
 * - refresh_token: Exchange refresh token for new access token
 * - client_credentials: Server-to-server authentication (no user context)
 * 
 * Request Body (authorization_code):
 * - grant_type: "authorization_code"
 * - code: Authorization code from /authorize
 * - redirect_uri: Must match the one used in /authorize
 * - client_id: OAuth client ID
 * - client_secret: OAuth client secret
 * - code_verifier: PKCE code verifier (required for public clients and whenever PKCE was used during authorization)
 * 
 * Request Body (refresh_token):
 * - grant_type: "refresh_token"
 * - refresh_token: Previously issued refresh token
 * - client_id: OAuth client ID
 * - client_secret: OAuth client secret
 * - scope: Optional - requested scope (must be subset of original)
 * 
 * Response:
 * - access_token: JWT access token
 * - token_type: "Bearer"
 * - expires_in: Seconds until expiration (3600)
 * - refresh_token: Refresh token (if offline_access scope)
 * - id_token: OIDC ID token (if openid scope)
 * - scope: Granted scopes
 */

import { randomBytes } from 'node:crypto'
import { verifyClient } from '../../../lib/oauth/clients.mjs'
import { readClientCredentials } from '../../../lib/oauth/clientCredentials.mjs'
import { resolveMachineAudience } from '../../../lib/oauth/scopes.mjs'
import { validateAndConsumeCode } from '../../../lib/oauth/codes.mjs'
import {
  generateAccessToken,
  generateIdToken,
  generateRefreshToken,
  verifyRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
} from '../../../lib/oauth/tokens.mjs'
import { isPkceRequired } from '../../../lib/oauth/pkce.mjs'
import { requiresRefreshToken, hasScope, filterScopes } from '../../../lib/oauth/scopes.mjs'
import logger from '../../../lib/logger.mjs'
import { findUserByUUID } from '../../../lib/oauth/userLookup.mjs'
import { isUserDisabled } from '../../../lib/userStatus.mjs'
import { runCors } from '../../../lib/cors.mjs'
import { apiRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

export default async function handler(req, res) {
  // Apply CORS
  if (runCors(req, res)) return

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(apiRateLimiter, req, res)
  if (res.writableEnded) return

  const { grant_type } = req.body

  try {
    if (grant_type === 'authorization_code') {
      return await handleAuthorizationCodeGrant(req, res)
    }

    if (grant_type === 'refresh_token') {
      return await handleRefreshTokenGrant(req, res)
    }

    if (grant_type === 'client_credentials') {
      return await handleClientCredentialsGrant(req, res)
    }

    return res.status(400).json({
      error: 'unsupported_grant_type',
      error_description: 'grant_type must be authorization_code, refresh_token, or client_credentials',
    })
  } catch (error) {
    // WHAT: Log the request body with secret-shaped fields redacted to presence flags
    // WHY: req.body can carry client_secret and refresh_token — logging it verbatim would
    //      write live credentials to the console/log aggregator on every unhandled error.
    const { client_secret, refresh_token, code, code_verifier, ...safeBody } = req.body || {}
    logger.error('Token endpoint error', {
      error: error.message,
      stack: error.stack,
      grant_type,
      body: {
        ...safeBody,
        has_client_secret: !!client_secret,
        has_refresh_token: !!refresh_token,
        has_code: !!code,
        has_code_verifier: !!code_verifier,
      },
    })

    return res.status(500).json({
      error: 'server_error',
      error_description: 'The request could not be completed. Try again.',
    })
  }
}

/**
 * Handle authorization_code grant type
 * 
 * Exchange authorization code for access token, refresh token, and ID token.
 */
async function handleAuthorizationCodeGrant(req, res) {
  const {
    code,
    redirect_uri,
    client_id,
    client_secret,
    code_verifier,
  } = req.body
  
  logger.info('Token exchange request', {
    client_id,
    has_code: !!code,
    has_redirect_uri: !!redirect_uri,
    has_client_secret: !!client_secret,
    has_code_verifier: !!code_verifier,
  })

  // Validate required parameters
  if (!code) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'code is required',
    })
  }

  if (!redirect_uri) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'redirect_uri is required',
    })
  }

  if (!client_id) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'client_id is required',
    })
  }

  // WHAT: Get client first to check auth method
  // WHY: Public clients (token_endpoint_auth_method: 'none') don't need client_secret
  const { getClient } = await import('../../../lib/oauth/clients.mjs')
  const client = await getClient(client_id)
  
  if (!client || client.status !== 'active') {
    logger.warn('Token request: invalid client', { client_id })
    return res.status(401).json({
      error: 'invalid_client',
      error_description: 'Invalid client',
    })
  }

  // WHAT: Validate client secret only for confidential clients
  // WHY: Public clients (SPA, mobile apps) use PKCE instead of client_secret
  if (client.token_endpoint_auth_method !== 'none') {
    if (!client_secret) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'client_secret is required',
      })
    }

    // Verify client credentials
    const verifiedClient = await verifyClient(client_id, client_secret)
    if (!verifiedClient) {
      logger.warn('Token request: invalid client credentials', { client_id })
      return res.status(401).json({
        error: 'invalid_client',
        error_description: 'Invalid client credentials',
      })
    }
  } else {
    // WHAT: For public clients, PKCE is mandatory
    // WHY: Without client_secret, PKCE provides the security
    if (!code_verifier) {
      logger.warn('Token request: public client missing PKCE', { client_id })
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'code_verifier is required for public clients',
      })
    }
    logger.info('Token request: public client with PKCE', { client_id })
  }

  // WHAT: code_verifier is now optional for confidential clients
  // WHY: It's only required if the authorization code was created with PKCE
  // The validateAndConsumeCode function will check if PKCE is required

  // Validate and consume authorization code
  const codeData = await validateAndConsumeCode({
    code,
    client_id,
    redirect_uri,
    code_verifier,
    requirePkce: isPkceRequired(client),
  })

  if (!codeData) {
    logger.warn('Token request: invalid or expired authorization code', {
      client_id,
      code_prefix: String(code).substring(0, 8) + '...',
    })
    return res.status(400).json({
      error: 'invalid_grant',
      error_description: 'Invalid or expired authorization code',
    })
  }

  const { user_id, scope, nonce } = codeData

  if (await refuseUnusableSubject(res, { userId: user_id, clientId: client_id, grantType: 'authorization_code' })) return

  // Generate access token
  const accessToken = await generateAccessToken({
    userId: user_id,
    clientId: client_id,
    scope,
  })

  const response = {
    access_token: accessToken.token,
    token_type: 'Bearer',
    expires_in: 3600, // 1 hour
    scope,
  }

  // Generate ID token if openid scope is present
  if (hasScope(scope, 'openid')) {
    const idToken = await generateIdToken({
      userId: user_id,
      clientId: client_id,
      scope,
      nonce, // Include nonce from authorization request
    })

    response.id_token = idToken.token
  }

  // Generate refresh token if offline_access scope is present
  if (requiresRefreshToken(scope)) {
    const refreshToken = await generateRefreshToken({
      userId: user_id,
      clientId: client_id,
      scope,
      accessTokenJti: accessToken.jti,
    })

    response.refresh_token = refreshToken.token
  }

  logger.info('Tokens issued', {
    client_id,
    user_id,
    scope,
    has_refresh_token: !!response.refresh_token,
    has_id_token: !!response.id_token,
  })

  return res.status(200).json(response)
}

/**
 * refuseUnusableSubject
 * WHAT: Choke point 3 of the account-status rule: a missing or disabled user gets no tokens.
 * WHY: Codes and refresh tokens outlive a disable; checking the subject here is what makes
 *      a disable effective for client apps (security-embargo issue 35).
 * @returns {boolean} true when the response was already sent
 */
async function refuseUnusableSubject(res, { userId, clientId, grantType }) {
  const subject = await findUserByUUID(userId)
  if (subject && !isUserDisabled(subject)) return false
  logger.warn('grant refused', {
    event: 'sso_grant_refused_user_state',
    userId,
    clientId,
    grantType,
    reason: subject ? 'disabled' : 'missing',
  })
  res.status(400).json({
    error: 'invalid_grant',
    error_description: 'The authorization grant is no longer valid',
  })
  return true
}

/**
 * Handle refresh_token grant type
 * 
 * Exchange refresh token for new access token (and optionally new refresh token).
 */
async function handleRefreshTokenGrant(req, res) {
  const {
    refresh_token,
    client_id,
    client_secret,
    scope: requestedScope,
  } = req.body

  // Validate required parameters
  if (!refresh_token) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'refresh_token is required',
    })
  }

  if (!client_id) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'client_id is required',
    })
  }

  // WHAT: Get client first to check auth method
  // WHY: Public clients don't need client_secret
  const { getClient } = await import('../../../lib/oauth/clients.mjs')
  const client = await getClient(client_id)
  
  if (!client || client.status !== 'active') {
    logger.warn('Refresh token request: invalid client', { client_id })
    return res.status(401).json({
      error: 'invalid_client',
      error_description: 'Invalid client',
    })
  }

  // WHAT: Validate client secret only for confidential clients
  // WHY: Public clients use PKCE and don't have a secret
  if (client.token_endpoint_auth_method !== 'none') {
    if (!client_secret) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'client_secret is required',
      })
    }

    // Verify client credentials
    const verifiedClient = await verifyClient(client_id, client_secret)
    if (!verifiedClient) {
      logger.warn('Refresh token request: invalid client credentials', { client_id })
      return res.status(401).json({
        error: 'invalid_client',
        error_description: 'Invalid client credentials',
      })
    }
  } else {
    logger.info('Refresh token request: public client (no secret required)', { client_id })
  }

  // Verify refresh token
  const tokenData = await verifyRefreshToken(refresh_token, { clientId: client_id, forRotation: true })
  if (!tokenData) {
    logger.warn('Refresh token request: invalid or expired refresh token', {
      client_id,
    })
    return res.status(400).json({
      error: 'invalid_grant',
      error_description: 'Invalid or expired refresh token',
    })
  }

  if (await refuseUnusableSubject(res, { userId: tokenData.user_id, clientId: client_id, grantType: 'refresh_token' })) {
    await revokeRefreshToken(refresh_token, { clientId: client_id, reason: 'account_unavailable' })
    return
  }

  // Determine final scope
  // If client requests specific scopes, they must be a subset of original scopes
  let finalScope = tokenData.scope
  if (requestedScope) {
    finalScope = filterScopes(requestedScope, tokenData.scope.split(' '))
    if (!finalScope) {
      return res.status(400).json({
        error: 'invalid_scope',
        error_description: 'Requested scope exceeds granted scope',
      })
    }
  }

  // WHAT: Exchange the refresh token first; access and ID tokens are made only after that.
  // WHY: A request that cannot exchange its token gets no tokens at all. The answer always
  //      carries the new refresh token, with the scope of the original grant.
  const accessTokenJti = randomBytes(16).toString('hex')
  const newRefreshToken = await rotateRefreshToken(refresh_token, { clientId: client_id, accessTokenJti })
  if (!newRefreshToken) {
    return res.status(400).json({
      error: 'invalid_grant',
      error_description: 'Invalid or expired refresh token',
    })
  }

  // Generate new access token
  const accessToken = await generateAccessToken({
    userId: tokenData.user_id,
    clientId: client_id,
    scope: finalScope,
    jti: accessTokenJti,
  })

  const response = {
    access_token: accessToken.token,
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: newRefreshToken.token,
    scope: finalScope,
  }

  // Generate new ID token if openid scope is present
  if (hasScope(finalScope, 'openid')) {
    const idToken = await generateIdToken({
      userId: tokenData.user_id,
      clientId: client_id,
      scope: finalScope,
    })

    response.id_token = idToken.token
  }

  logger.info('Tokens refreshed', {
    client_id,
    user_id: tokenData.user_id,
    scope: finalScope,
  })

  return res.status(200).json(response)
}

/**
 * Handle client_credentials grant type
 * 
 * WHAT: Server-to-server authentication without user context
 * WHY: Allows apps (like Launchmass) to call SSO APIs to manage permissions
 * HOW: Validate client credentials, issue access token with requested scopes
 * 
 * This grant type is used for machine-to-machine communication where
 * the client is acting on its own behalf, not on behalf of a user.
 * 
 * Required for Phase 4C/4D: Apps need to authenticate with SSO to call
 * PUT/DELETE permission APIs.
 */
async function handleClientCredentialsGrant(req, res) {
  const { scope: requestedScope, resource: requestedResource } = req.body

  const credentials = readClientCredentials(req)
  if (!credentials.ok) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: credentials.reason,
    })
  }
  const { client_id, client_secret } = credentials

  // Validate required parameters
  if (!client_id) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'client_id is required',
    })
  }

  if (!client_secret) {
    return res.status(400).json({
      error: 'invalid_request',
      error_description: 'client_secret is required for client_credentials grant',
    })
  }

  // WHAT: Get client and check if it supports client_credentials
  // WHY: Not all clients should be allowed to use this grant type
  const { getClient } = await import('../../../lib/oauth/clients.mjs')
  const client = await getClient(client_id)
  
  if (!client || client.status !== 'active') {
    logger.warn('Client credentials request: invalid client', { client_id })
    return res.status(401).json({
      error: 'invalid_client',
      error_description: 'Invalid client',
    })
  }

  // WHAT: Check if client is authorized for client_credentials grant
  // WHY: Only confidential clients (with secrets) can use this grant type
  if (!client.grant_types || !client.grant_types.includes('client_credentials')) {
    logger.warn('Client credentials request: grant type not allowed', { client_id })
    return res.status(400).json({
      error: 'unauthorized_client',
      error_description: 'Client is not authorized to use client_credentials grant type',
    })
  }

  // Verify client credentials
  const verifiedClient = await verifyClient(client_id, client_secret)
  if (!verifiedClient) {
    logger.warn('Client credentials request: invalid credentials', { client_id })
    return res.status(401).json({
      error: 'invalid_client',
      error_description: 'Invalid client credentials',
    })
  }

  // WHAT: `scope` is mandatory on this grant.
  // WHY: this used to fall back to `manage_permissions` - the strongest machine scope there
  //      is, letting its bearer rewrite any user's app-permission records. A caller that
  //      simply forgot the parameter was silently handed it. Failing closed costs one
  //      explicit parameter and removes a privilege-escalation-by-omission path.
  if (!requestedScope || !requestedScope.trim()) {
    return res.status(400).json({
      error: 'invalid_scope',
      error_description: 'scope is required for the client_credentials grant',
    })
  }

  // WHAT: Validate and filter requested scopes
  // WHY: Client can only request scopes it's authorized for
  let finalScope = requestedScope
  const requestedScopes = finalScope.split(' ').filter(Boolean)
  const allowedScopes = client.allowed_scopes || []
  
  // Check each requested scope is in allowed_scopes
  for (const scope of requestedScopes) {
    if (!allowedScopes.includes(scope)) {
      logger.warn('Client credentials request: invalid scope requested', {
        client_id,
        requested: scope,
        allowed: allowedScopes,
      })
      return res.status(400).json({
        error: 'invalid_scope',
        error_description: `Scope '${scope}' is not allowed for this client`,
      })
    }
  }

  finalScope = requestedScopes.join(' ')

  // WHAT: Derive the token's audience from the resource prefix its scopes carry, and refuse
  //       to mint one token that spans two resources.
  // WHY: `aud` must name the resource server so it can reject a token minted for somebody
  //       else (RFC 9068 s4). Deriving it from the already-validated `allowed_scopes` means
  //       there is no second list to keep in sync - a client can only reach a resource it
  //       already holds a scope for. Scopes with no `<resource>:` prefix (manage_permissions,
  //       read:cards) name no resource, so those tokens keep their previous `aud` unchanged.
  const resolved = resolveMachineAudience(requestedScopes)

  if (!resolved.ok) {
    logger.warn('Client credentials request: scopes span multiple resources', {
      client_id,
      resources: resolved.resources,
    })
    return res.status(400).json({
      error: 'invalid_scope',
      error_description: `A single token cannot span multiple resources (${resolved.resources.join(', ')}); request one token per resource`,
    })
  }

  const audience = resolved.audience || undefined

  // WHAT: RFC 8707 `resource` is accepted only as an assertion of what the scopes already say.
  // WHY: honouring a `resource` the scopes do not support would let a caller aim a token at a
  //       service it holds no scope for.
  if (requestedResource && requestedResource !== audience) {
    return res.status(400).json({
      error: 'invalid_target',
      error_description: audience
        ? `resource '${requestedResource}' does not match the resource named by the requested scopes ('${audience}')`
        : `resource '${requestedResource}' is not supported by the requested scopes`,
    })
  }

  // WHAT: Generate access token without user context
  // WHY: This is machine-to-machine auth, no user involved
  // HOW: Use null userId to indicate client-only token
  const accessToken = await generateAccessToken({
    userId: null, // No user context
    clientId: client_id,
    scope: finalScope,
    audience,
  })

  const response = {
    access_token: accessToken.token,
    token_type: 'Bearer',
    expires_in: 3600, // 1 hour
    scope: finalScope,
  }

  logger.info('Client credentials token issued', {
    client_id,
    scope: finalScope,
    audience: audience || client_id,
  })

  return res.status(200).json(response)
}
