/**
 * OAuth2/OIDC Token Generation Module
 * 
 * Handles generation and verification of:
 * - JWT access tokens (RS256 signature)
 * - OIDC ID tokens (RS256 signature with user claims)
 * - Refresh tokens (with rotation support)
 * 
 * Security:
 * - Access tokens are stateless JWTs signed with RSA private key
 * - Refresh tokens are stored hashed in database with rotation tracking
 * - ID tokens include standard OIDC claims
 * - All tokens include jti (JWT ID) for revocation support
 */

import jwt from 'jsonwebtoken'
import { readFileSync, existsSync } from 'fs'
import { resolve } from 'path'
import { randomBytes, createHash } from 'crypto'
import { getDb } from '../db.mjs'
import { getBaseUrl } from '../baseUrl.mjs'
import logger from '../logger.mjs'
import { findUserByUUID } from './userLookup.mjs'

// Load RSA keys (lazy load to avoid errors at import time)
let PRIVATE_KEY = null
let PUBLIC_KEY = null

/**
 * Load RSA keys from filesystem
 * 
 * Keys are loaded lazily to avoid issues during cold starts or if keys don't exist yet.
 */
/**
 * Load RSA keys from environment variables or filesystem
 * 
 * WHAT: Tries environment variables first, then falls back to filesystem
 * WHY: Vercel and other serverless platforms use environment variables for secrets
 * HOW: Check JWT_PRIVATE_KEY and JWT_PUBLIC_KEY env vars, then try reading from keys/ directory
 * 
 * Keys are loaded lazily to avoid issues during cold starts or if keys don't exist yet.
 */
function loadKeys() {
  if (PRIVATE_KEY && PUBLIC_KEY) {
    return { PRIVATE_KEY, PUBLIC_KEY }
  }

  // WHAT: Try loading keys from environment variables first (for serverless deployments)
  // WHY: Vercel, AWS Lambda, etc. don't have persistent filesystem but support env vars
  if ((process.env.SSO_JWT_PRIVATE_KEY ?? process.env.JWT_PRIVATE_KEY) && (process.env.SSO_JWT_PUBLIC_KEY ?? process.env.JWT_PUBLIC_KEY)) {
    try {
      // WHAT: Environment variables may have escaped newlines, convert them to real newlines
      // WHY: Vercel/GitHub Secrets often escape newlines as \n literal strings
      PRIVATE_KEY = (process.env.SSO_JWT_PRIVATE_KEY ?? process.env.JWT_PRIVATE_KEY).replace(/\\n/g, '\n')
      PUBLIC_KEY = (process.env.SSO_JWT_PUBLIC_KEY ?? process.env.JWT_PUBLIC_KEY).replace(/\\n/g, '\n')
      
      logger.info('RSA keys loaded from environment variables')
      return { PRIVATE_KEY, PUBLIC_KEY }
    } catch (error) {
      logger.warn('Failed to load RSA keys from environment variables', { error: error.message })
      // Fall through to filesystem loading
    }
  }

  // WHAT: Fall back to loading keys from filesystem (for local development)
  // WHY: Local dev uses files, production uses env vars
  try {
    const keysDir = resolve(process.cwd(), 'keys')
    const privateKeyPath = resolve(keysDir, 'private.pem')
    const publicKeyPath = resolve(keysDir, 'public.pem')
    
    if (existsSync(privateKeyPath) && existsSync(publicKeyPath)) {
      PRIVATE_KEY = readFileSync(privateKeyPath, 'utf8')
      PUBLIC_KEY = readFileSync(publicKeyPath, 'utf8')
      
      logger.info('RSA keys loaded from filesystem')
      return { PRIVATE_KEY, PUBLIC_KEY }
    }
  } catch (error) {
    logger.warn('Failed to load RSA keys from filesystem', { error: error.message })
  }

  // WHAT: No keys found - throw helpful error
  // WHY: Without keys, OAuth cannot work at all
  throw new Error(
    'Failed to load RSA keys. ' +
    'Set JWT_PRIVATE_KEY and JWT_PUBLIC_KEY environment variables, ' +
    'OR create keys locally: ' +
    'openssl genrsa -out keys/private.pem 2048 && openssl rsa -in keys/private.pem -pubout -out keys/public.pem'
  )
}

// Token configuration
// WHAT: JWT_ISSUER overrides, then the canonical base URL.
// WHY: Must resolve identically to the OIDC discovery document's issuer
//      (pages/api/.well-known/openid-configuration.js) — the two previously used
//      opposite precedence, so setting both vars to different values made
//      spec-compliant clients reject every token.
const JWT_ISSUER = (process.env.SSO_JWT_ISSUER ?? process.env.JWT_ISSUER) || getBaseUrl()
const JWT_KEY_ID = (process.env.SSO_JWT_KEY_ID ?? process.env.JWT_KEY_ID) || 'sso-2025'
const ACCESS_TOKEN_LIFETIME = parseInt((process.env.SSO_OAUTH2_ACCESS_TOKEN_LIFETIME ?? process.env.OAUTH2_ACCESS_TOKEN_LIFETIME) || '3600', 10) // 1 hour
const REFRESH_TOKEN_LIFETIME = parseInt((process.env.SSO_OAUTH2_REFRESH_TOKEN_LIFETIME ?? process.env.OAUTH2_REFRESH_TOKEN_LIFETIME) || '2592000', 10) // 30 days
// How long an exchanged refresh token is still accepted (parallel requests, a lost answer).
const ROTATION_GRACE_MS = 30_000

/**
 * Generate JWT access token
 * 
 * Access tokens are stateless JWTs that can be verified by any service with the public key.
 * They contain minimal claims to keep size small.
 * 
 * @param {Object} params
 * @param {string|null} [params.userId] - User UUID, or null/omitted for a
 *   client_credentials token that has no user context
 * @param {string} params.clientId - Client ID
 * @param {string} params.scope - Space-separated scopes
 * @param {string} [params.audience] - Resource the token is FOR (RFC 8707). Defaults to
 *   clientId, which is the caller itself - correct only when the resource server and the
 *   client are the same party.
 * @param {number} [params.expiresIn] - Token lifetime in seconds, at most the configured lifetime
 * @param {string} [params.jti] - Token ID, when it must be known before the token is made
 * @returns {Promise<{token: string, jti: string, expiresAt: string}>}
 */
export async function generateAccessToken(params) {
  const {
    userId = null, clientId, scope, audience, expiresIn = ACCESS_TOKEN_LIFETIME,
    jti = randomBytes(16).toString('hex'), // Unique token ID for revocation
  } = params

  // WHAT: clientId and scope are mandatory; userId is not.
  // WHY: the client_credentials grant is machine-to-machine and deliberately has no
  //      user context - pages/api/oauth/token.js passes userId: null. Requiring a
  //      truthy userId here made that grant throw on every request, which the token
  //      endpoint's catch turned into an HTTP 500 server_error.
  if (!clientId || !scope) {
    throw new Error('clientId and scope are required')
  }

  const { PRIVATE_KEY } = loadKeys()
  const now = Math.floor(Date.now() / 1000)
  const exp = now + Math.min(expiresIn, ACCESS_TOKEN_LIFETIME)

  const payload = {
    iss: JWT_ISSUER, // Issuer
    // WHAT: `aud` names the RESOURCE the token is for, falling back to the caller's own
    //       client id when no resource was requested.
    // WHY: a resource server's only standards-conformant way to reject a token minted for
    //       somebody else is to check that it is in `aud` (RFC 9068 s4). With `aud` hard-wired
    //       to the caller, every token OpenClaw obtains reads `aud: <openclaw-client-id>`, so
    //       classscout cannot tell a token meant for it from one meant for salesleadgenerator
    //       and has to fall back to allow-listing caller ids. The default keeps every existing
    //       single-party token byte-identical.
    aud: audience || clientId,
    exp, // Expiration time
    iat: now, // Issued at
    jti, // JWT ID (for revocation)
    scope, // Granted scopes
    client_id: clientId,
    token_type: 'access_token',
  }

  // WHAT: only user-bound tokens carry a `sub` claim.
  // WHY: validateAccessToken() maps a missing `sub` back to userId: null, which is what
  //      the permission routes already expect from a client_credentials token. Setting
  //      `sub` to the clientId instead would let a machine token satisfy a user-identity
  //      comparison (canReadOwnPermission) it must never satisfy.
  if (userId) {
    payload.sub = userId
  }

  try {
    const token = jwt.sign(payload, PRIVATE_KEY, {
      algorithm: 'RS256',
      keyid: JWT_KEY_ID,
    })

    const expiresAt = new Date(exp * 1000).toISOString()

    logger.info('Access token generated', {
      jti,
      userId,
      clientId,
      scope,
      expiresAt,
    })

    return { token, jti, expiresAt }
  } catch (error) {
    logger.error('Failed to generate access token', {
      error: error.message,
      userId,
      clientId,
    })
    throw error
  }
}

/**
 * Generate OIDC ID token
 * 
 * WHAT: Creates a JWT ID token with user identity claims per OpenID Connect spec
 * WHY: OAuth clients need user information to authenticate and personalize their service
 * HOW: Fetch user from either admin or public collection, encode claims as signed JWT
 * 
 * CRITICAL: Uses unified user lookup to support both admin and public users.
 * Previously only searched publicUsers collection, causing "User not found" errors for admin users.
 * 
 * ID tokens are JWTs containing user identity information.
 * They follow OpenID Connect standard claims.
 * 
 * @param {Object} params
 * @param {string} params.userId - User UUID
 * @param {string} params.clientId - Client ID
 * @param {string} params.scope - Space-separated scopes
 * @param {string} [params.nonce] - OIDC nonce for replay attack prevention
 * @param {number} [params.expiresIn] - Token lifetime in seconds (default: 3600)
 * @returns {Promise<{token: string, jti: string, expiresAt: string}>}
 */
export async function generateIdToken(params) {
  const { userId, clientId, scope, nonce, expiresIn = ACCESS_TOKEN_LIFETIME } = params

  if (!userId || !clientId) {
    throw new Error('userId and clientId are required')
  }

  // WHAT: Fetch user data from either admin or public collection
  // WHY: OAuth needs to support both admin users (users collection) and public users (publicUsers collection)
  // HOW: Use unified lookup that checks both collections
  const user = await findUserByUUID(userId)
  if (!user) {
    logger.error('Failed to generate ID token: user not found', {
      userId,
      clientId,
      timestamp: new Date().toISOString(),
    })
    throw new Error(`User not found: ${userId}`)
  }

  logger.info('Generating ID token', {
    userId,
    userType: user.type,
    userRole: user.role,
    clientId,
  })

  const { PRIVATE_KEY } = loadKeys()
  const jti = randomBytes(16).toString('hex')
  const now = Math.floor(Date.now() / 1000)
  const exp = now + expiresIn

  // WHAT: Build standard OIDC claims
  // WHY: OpenID Connect spec requires these claims for interoperability
  const payload = {
    iss: JWT_ISSUER,
    sub: userId,
    aud: clientId,
    exp,
    iat: now,
    jti,
  }

  // WHAT: Include nonce if provided (OIDC security)
  // WHY: Nonce prevents replay attacks by ensuring ID token is fresh
  if (nonce) {
    payload.nonce = nonce
  }

  // WHAT: Add claims based on requested scopes
  // WHY: Scopes control what user information is shared with the client
  const scopes = scope.split(' ')

  if (scopes.includes('profile')) {
    payload.name = user.name
    payload.updated_at = user.updatedAt
    
    // WHAT: Include user type and role in profile claims
    // WHY: Client apps may need to know if user is admin or public for authorization
    payload.user_type = user.type // 'admin' or 'public'
    payload.role = user.role // 'admin' or 'user'
    
    // WHAT: Include orgId for public users
    // WHY: Client apps may need organization context for multi-tenant features
    if (user.orgId) {
      payload.org_id = user.orgId
    }
  }

  if (scopes.includes('email')) {
    payload.email = user.email
    payload.email_verified = user.emailVerified === true // the owner proved the inbox, as /userinfo says
  }

  try {
    const token = jwt.sign(payload, PRIVATE_KEY, {
      algorithm: 'RS256',
      keyid: JWT_KEY_ID,
    })

    const expiresAt = new Date(exp * 1000).toISOString()

    logger.info('ID token generated', {
      jti,
      userId,
      clientId,
      scope,
      expiresAt,
    })

    return { token, jti, expiresAt }
  } catch (error) {
    logger.error('Failed to generate ID token', {
      error: error.message,
      userId,
      clientId,
    })
    throw error
  }
}

/**
 * Generate refresh token
 * 
 * Refresh tokens are long-lived tokens stored in the database.
 * They are hashed before storage and support rotation (new token issued on each use).
 * 
 * @param {Object} params
 * @param {string} params.userId - User UUID
 * @param {string} params.clientId - Client ID
 * @param {string} params.scope - Space-separated scopes
 * @param {string} [params.accessTokenJti] - JTI of associated access token
 * @param {string} [params.parentToken] - Parent refresh token (for rotation tracking)
 * @param {string} [params.familyId] - Family of the parent; a first token starts its own
 * @param {number} [params.expiresIn] - Token lifetime in seconds (default: 30 days)
 * @returns {Promise<{token: string, tokenHash: string, expiresAt: string}>}
 */
export async function generateRefreshToken(params) {
  const {
    userId,
    clientId,
    scope,
    accessTokenJti = null,
    parentToken = null,
    familyId = null,
    expiresIn = REFRESH_TOKEN_LIFETIME,
  } = params

  if (!userId || !clientId || !scope) {
    throw new Error('userId, clientId, and scope are required')
  }

  // Generate secure random token (256 bits)
  const token = randomBytes(32).toString('hex')
  const tokenHash = createHash('sha256').update(token).digest('hex')

  const now = new Date()
  const expiresAt = new Date(now.getTime() + expiresIn * 1000)

  const refreshToken = {
    token: tokenHash, // Store hashed version
    client_id: clientId,
    user_id: userId,
    scope,
    access_token_jti: accessTokenJti,
    expires_at: expiresAt.toISOString(),
    revoked_at: null,
    revoke_reason: null,
    parent_token: parentToken, // For rotation tracking
    family_id: familyId || tokenHash, // Same for every token that came from one sign-in
    created_at: now.toISOString(),
    last_used_at: null,
  }

  try {
    const db = await getDb()
    await db.collection('refreshTokens').insertOne(refreshToken)

    // Create indexes if they don't exist
    await db.collection('refreshTokens').createIndex({ token: 1 }, { unique: true })
    await db.collection('refreshTokens').createIndex({ user_id: 1 })
    await db.collection('refreshTokens').createIndex({ client_id: 1 })
    await db.collection('refreshTokens').createIndex({ family_id: 1 })
    await db.collection('refreshTokens').createIndex({ parent_token: 1 })
    await db.collection('refreshTokens').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 })

    logger.info('Refresh token generated', {
      tokenHash: tokenHash.substring(0, 16) + '...',
      userId,
      clientId,
      scope,
      expiresAt: refreshToken.expires_at,
    })

    // Return plaintext token (only time it's visible)
    return {
      token,
      tokenHash,
      expiresAt: refreshToken.expires_at,
    }
  } catch (error) {
    logger.error('Failed to generate refresh token', {
      error: error.message,
      userId,
      clientId,
    })
    throw error
  }
}

/**
 * Verify and decode JWT access token
 * 
 * @param {string} token - JWT access token
 * @returns {Promise<Object|null>} - Decoded token payload or null if invalid
 */
export async function verifyAccessToken(token) {
  if (!token) {
    return null
  }

  try {
    const { PUBLIC_KEY } = loadKeys()

    const decoded = jwt.verify(token, PUBLIC_KEY, {
      algorithms: ['RS256'],
      issuer: JWT_ISSUER,
    })

    // Check if token is in revocation list
    const isRevoked = await isTokenRevoked(decoded.jti)
    if (isRevoked) {
      logger.warn('Access token is revoked', { jti: decoded.jti })
      return null
    }

    if (decoded.exp - decoded.iat > ACCESS_TOKEN_LIFETIME) {
      logger.warn('Access token with a long lifetime used', {
        event: 'oauth_access_token_overlong', jti: decoded.jti, clientId: decoded.client_id,
      })
    }

    return decoded
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      logger.debug('Access token expired', { token: token.substring(0, 20) + '...' })
    } else if (error.name === 'JsonWebTokenError') {
      logger.warn('Invalid access token', { error: error.message })
    } else {
      logger.error('Failed to verify access token', { error: error.message })
    }
    return null
  }
}

const hashToken = (token) => createHash('sha256').update(token).digest('hex')

/** A token issued before families were recorded starts its own family. */
const familyOf = (row) => row.family_id || row.token

/**
 * revokeTokenFamily
 * WHAT: Ends every refresh token that came from the same sign-in, and with them their access tokens.
 */
async function revokeTokenFamily(db, row, reason) {
  const tokens = db.collection('refreshTokens')
  const revoke = { $set: { revoked_at: new Date().toISOString(), revoke_reason: reason } }
  await tokens.updateMany({ token: row.token, revoked_at: null }, revoke)
  // ponytail: this loop follows parent links of tokens issued before families were recorded;
  //           remove it after 2027-03-01, when the last of those has expired.
  let last = row
  for (let i = 0; i < 50 && !last.family_id; i += 1) {
    const child = await tokens.findOne({ parent_token: last.token })
    if (!child) break
    last = child
    await tokens.updateMany({ token: last.token, revoked_at: null }, revoke)
  }
  await tokens.updateMany({ family_id: { $in: [familyOf(row), familyOf(last)] }, revoked_at: null }, revoke)
}

/**
 * canRotateAgain
 * WHAT: A token that was exchanged a moment ago may be exchanged once more, unless its family was
 *       ended since.
 * WHY: Two requests of one app can refresh at the same time, and an answer can get lost on the
 *      way. Neither may sign the user out.
 */
async function canRotateAgain(db, row) {
  if (row.revoke_reason !== 'rotated') return false
  if (Date.now() - Date.parse(row.revoked_at) > ROTATION_GRACE_MS) return false
  const ended = await db.collection('refreshTokens').findOne({
    family_id: familyOf(row),
    revoke_reason: { $nin: [null, 'rotated'] },
  })
  return !ended
}

/**
 * Look up a refresh token that is still usable. Read only, except for the repeated-use rule below.
 *
 * @param {string} token - Plaintext refresh token
 * @param {Object} [options]
 * @param {string} [options.clientId] - Only a token of this client counts
 * @param {boolean} [options.forRotation] - The caller wants to exchange it: a token exchanged a
 *   moment ago is still accepted, and a later second use ends the whole family
 * @returns {Promise<Object|null>} - Token metadata or null if invalid/expired/revoked
 * @throws when the database cannot answer, so that a fault is never reported as an invalid token
 */
export async function verifyRefreshToken(token, { clientId = null, forRotation = false } = {}) {
  if (typeof token !== 'string' || !token) return null

  const db = await getDb()
  const query = { token: hashToken(token) }
  if (clientId) query.client_id = clientId
  const row = await db.collection('refreshTokens').findOne(query)

  const refuse = (reason) => {
    logger.warn('Refresh token refused', { reason, clientId: row?.client_id ?? clientId, userId: row?.user_id })
    return null
  }
  if (!row) return refuse('not_found')
  if (Date.now() > Date.parse(row.expires_at)) return refuse('expired')
  if (!row.revoked_at) return row
  if (!forRotation) return refuse(row.revoke_reason || 'revoked')
  if (await canRotateAgain(db, row)) return row
  if (row.revoke_reason === 'rotated') {
    await revokeTokenFamily(db, row, 'reuse_detected')
    logger.warn('Refresh token used again', {
      event: 'oauth_refresh_token_reuse', clientId: row.client_id, userId: row.user_id,
    })
  }
  return refuse(row.revoke_reason || 'revoked')
}

/**
 * Exchange a refresh token: the old one is marked as used in one atomic step, then a new one of
 * the same family is stored.
 *
 * @param {string} oldToken - Current refresh token
 * @param {Object} options
 * @param {string} options.clientId - Client that presents the token
 * @param {string} options.accessTokenJti - JTI of the access token that will go with the new one
 * @returns {Promise<Object|null>} - New refresh token, or null if the old one is not usable
 */
export async function rotateRefreshToken(oldToken, { clientId, accessTokenJti }) {
  const db = await getDb()
  const tokens = db.collection('refreshTokens')
  const key = { token: hashToken(oldToken), client_id: clientId }
  const now = new Date().toISOString()

  const claimed = await tokens.findOneAndUpdate(
    { ...key, revoked_at: null, expires_at: { $gt: now } },
    { $set: { revoked_at: now, revoke_reason: 'rotated', last_used_at: now } },
    { returnDocument: 'after' }
  )
  const row = claimed ?? await tokens.findOne(key)
  if (!row || (!claimed && !await canRotateAgain(db, row))) return null

  try {
    const newToken = await generateRefreshToken({
      userId: row.user_id,
      clientId: row.client_id,
      scope: row.scope,
      accessTokenJti,
      parentToken: row.token, // Track rotation chain
      familyId: familyOf(row),
    })
    logger.info('Refresh token rotated', { userId: row.user_id, clientId: row.client_id, parallel: !claimed })
    return newToken
  } catch (error) {
    // WHAT: Give the old token back when the new one could not be stored.
    if (claimed) {
      await tokens.updateOne({ ...key, revoked_at: now, revoke_reason: 'rotated' }, { $set: { revoked_at: null, revoke_reason: null } })
        .catch(() => {})
    }
    throw error
  }
}

/**
 * End a refresh token and everything that came from the same sign-in.
 *
 * @param {string} token - Plaintext refresh token
 * @param {Object} options
 * @param {string} options.clientId - Only a token of this client is ended
 * @param {string} [options.reason] - Reason for revocation
 * @returns {Promise<boolean>} - True if the token belongs to this client
 */
export async function revokeRefreshToken(token, { clientId, reason = 'manual' }) {
  const db = await getDb()
  const row = await db.collection('refreshTokens').findOne({ token: hashToken(token), client_id: clientId })
  if (!row) return false
  await revokeTokenFamily(db, row, reason)
  logger.info('Refresh token revoked', { reason, userId: row.user_id, clientId })
  return true
}

/**
 * End one access token before its time.
 * WHAT: Its jti is kept in `revokedAccessTokens` until the token would have expired.
 *
 * @returns {Promise<boolean>} - True if the token was valid and belongs to this client
 * @throws when the revocation could not be stored
 */
export async function revokeAccessToken(token, { clientId }) {
  let decoded
  try {
    decoded = jwt.verify(token, loadKeys().PUBLIC_KEY, { algorithms: ['RS256'], issuer: JWT_ISSUER })
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return false // expired or not ours: nothing to end
    throw error
  }
  if (decoded.client_id !== clientId || decoded.token_type !== 'access_token' || !decoded.jti) return false

  const db = await getDb()
  const revoked = db.collection('revokedAccessTokens')
  await revoked.updateOne(
    { jti: decoded.jti },
    { $setOnInsert: { client_id: clientId, revoked_at: new Date(), expires_at: new Date(decoded.exp * 1000) } },
    { upsert: true }
  )
  await revoked.createIndex({ jti: 1 }, { unique: true })
  await revoked.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 })
  logger.info('Access token revoked', { jti: decoded.jti, clientId })
  return true
}

/**
 * Revoke all refresh tokens for a user (on logout, password change, etc.)
 * 
 * @param {string} userId - User UUID
 * @param {string} [clientId] - Optional: only revoke tokens for specific client
 * @param {string} [reason] - Reason for revocation
 * @returns {Promise<number>} - Number of tokens revoked
 */
export async function revokeUserRefreshTokens(userId, clientId = null, reason = 'user_logout') {
  if (!userId) {
    throw new Error('userId is required')
  }

  try {
    const db = await getDb()
    const query = { user_id: userId, revoked_at: null }

    if (clientId) {
      query.client_id = clientId
    }

    const result = await db.collection('refreshTokens').updateMany(query, {
      $set: {
        revoked_at: new Date().toISOString(),
        revoke_reason: reason,
      },
    })

    logger.info('User refresh tokens revoked', {
      userId,
      clientId: clientId || 'all',
      count: result.modifiedCount,
      reason,
    })

    return result.modifiedCount
  } catch (error) {
    logger.error('Failed to revoke user refresh tokens', { error: error.message, userId })
    throw error
  }
}

/**
 * Check if an access token was ended early: by itself, or with the refresh token it came with.
 * Throws when the database cannot answer; verifyAccessToken then refuses the token.
 */
async function isTokenRevoked(jti) {
  if (!jti) return false
  const db = await getDb()
  return Boolean(
    await db.collection('revokedAccessTokens').findOne({ jti })
    || await db.collection('refreshTokens').findOne({ access_token_jti: jti, revoked_at: { $ne: null } })
  )
}

/**
 * Get public key in PEM format (for JWKS endpoint)
 * 
 * @returns {string} - Public key PEM
 */
export function getPublicKey() {
  const { PUBLIC_KEY } = loadKeys()
  return PUBLIC_KEY
}

/**
 * Get public key in JWK format (for JWKS endpoint)
 * 
 * @returns {Object} - JWK object
 */
export function getPublicKeyJwk() {
  const { PUBLIC_KEY } = loadKeys()

  // Parse PEM to JWK (simplified - for production use a library like node-jose)
  // This is a basic implementation for RSA keys
  const jwk = {
    kty: 'RSA',
    use: 'sig',
    kid: JWT_KEY_ID,
    alg: 'RS256',
    // Note: For full JWK, you'd need to extract n (modulus) and e (exponent) from the key
    // For now, we'll implement this properly when setting up the JWKS endpoint
  }

  return jwk
}

/**
 * Decode JWT without verification (for debugging only)
 * 
 * @param {string} token - JWT token
 * @returns {Object|null} - Decoded payload (unverified)
 */
export function decodeToken(token) {
  if (!token) {
    return null
  }

  try {
    return jwt.decode(token)
  } catch (error) {
    logger.error('Failed to decode token', { error: error.message })
    return null
  }
}
