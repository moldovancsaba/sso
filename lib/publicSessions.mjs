// WHAT: Public user session management for SSO service
// WHY: Separate session handling for public users (different cookie, different collection)
// Strategic: Keep public user sessions separate from admin sessions for security

import { randomBytes, createHash } from 'crypto'
import { getDb } from './db.mjs'
import logger from './logger.mjs'
import { isUserDisabled, AccountDisabledError } from './userStatus.mjs'

// WHAT: Default cookie name must match what's used in login endpoints
// WHY: Inconsistent defaults cause session validation failures
export const SESSION_COOKIE_NAME = (process.env.SSO_PUBLIC_SESSION_COOKIE ?? process.env.PUBLIC_SESSION_COOKIE) || 'public-session'
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

function parseCookies(cookieHeader = '') {
  return Object.fromEntries(
    cookieHeader.split(';').map(c => {
      const [key, ...val] = c.trim().split('=')
      return [key, val.join('=')]
    })
  )
}

function normalizeIpAddress(ip = '') {
  const firstHop = (ip || '').toString().split(',')[0].trim()
  if (!firstHop) return 'unknown'
  return firstHop.replace(/^::ffff:/, '')
}

function normalizeUserAgent(userAgent = '') {
  const normalized = (userAgent || '').toString().trim()
  return normalized || 'unknown'
}

export function getSessionRequestMetadata(req) {
  return {
    ip: normalizeIpAddress(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.connection?.remoteAddress || ''),
    userAgent: normalizeUserAgent(req.headers['user-agent'] || ''),
  }
}

export function buildPublicSessionDeviceFingerprint(metadata = {}) {
  const components = [
    normalizeIpAddress(metadata.ip),
    normalizeUserAgent(metadata.userAgent),
  ].join('|')

  return createHash('sha256').update(components).digest('hex').substring(0, 32)
}

export function isPublicSessionBoundToRequest(session, req) {
  if (!session?.deviceFingerprint) return false
  const currentFingerprint = buildPublicSessionDeviceFingerprint(getSessionRequestMetadata(req))
  return currentFingerprint === session.deviceFingerprint
}

/**
 * WHAT: Create a new public user session
 * WHY: Track logged-in public users with HttpOnly cookies
 * 
 * @param {string} userId - User UUID
 * @param {Object} metadata - { ip, userAgent }
 * @returns {Promise<string>} Session token (to be stored in cookie)
 */
export async function createPublicSession(userId, metadata = {}) {
  // WHAT: Choke point 1 of the account-status rule (lib/userStatus.mjs).
  // WHY: Every sign-in method (password, PIN, magic link, Google, Facebook, admin
  //      completion) ends here, so a disabled user gets no session by any method.
  const { findPublicUserById } = await import('./publicUsers.mjs')
  const user = await findPublicUserById(userId)
  if (!user) throw new Error('User not found')
  if (isUserDisabled(user)) {
    logger.warn('session refused', { event: 'sso_session_refused_disabled', userId })
    throw new AccountDisabledError()
  }

  const db = await getDb()
  const sessionsCollection = db.collection('publicSessions')
  
  // WHAT: Generate random session token (32 bytes = 64 hex chars)
  const token = randomBytes(32).toString('hex')
  
  // WHAT: Hash token before storing (never store raw tokens)
  // WHY: If database is compromised, attacker can't use stored tokens
  const tokenHash = createHash('sha256').update(token).digest('hex')
  
  const now = new Date()
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS)
  
  const session = {
    tokenHash,
    userId,
    createdAt: now.toISOString(),
    authenticatedAt: metadata.authenticatedAt || now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    lastAccessedAt: now.toISOString(),
    ip: metadata.ip || null,
    userAgent: metadata.userAgent || null,
    loginMethod: metadata.loginMethod || null,
    deviceFingerprint: buildPublicSessionDeviceFingerprint(metadata),
  }
  
  await sessionsCollection.insertOne(session)
  
  // WHAT: Create TTL index on expiresAt for automatic cleanup
  await sessionsCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  
  logger.info('Public user session created', {
    userId,
    expiresAt: session.expiresAt,
    ip: metadata.ip,
  })
  
  // WHAT: Return raw token (to be stored in cookie)
  // WHY: Cookie will contain raw token; we compare hash on validation
  return token
}

/**
 * WHAT: Validate public user session token
 * WHY: Check if user is logged in
 * 
 * @param {string} token - Session token from cookie
 * @returns {Promise<Object|null>} { userId, session } if valid, null otherwise
 */
export async function validatePublicSession(token) {
  const result = await validatePublicSessionWithContext(token)
  if (!result.valid) return null

  return {
    userId: result.userId,
    session: result.session,
  }
}

export async function validatePublicSessionWithContext(token) {
  if (!token) return { valid: false, reason: 'invalid_token' }
  
  const db = await getDb()
  const sessionsCollection = db.collection('publicSessions')
  
  // WHAT: Hash token to compare with stored hash
  const tokenHash = createHash('sha256').update(token).digest('hex')
  
  // WHAT: Find session and check if not expired
  const session = await sessionsCollection.findOne({
    tokenHash,
    expiresAt: { $gt: new Date().toISOString() },
  })
  
  if (!session) {
    return { valid: false, reason: 'session_not_found' }
  }
  
  // WHAT: Update last accessed timestamp AND extend expiration (sliding session)
  // WHY: Keep active users logged in without forcing re-login after 30 days
  const now = new Date()
  const newExpiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS)
  
  await sessionsCollection.updateOne(
    { _id: session._id },
    { 
      $set: { 
        lastAccessedAt: now.toISOString(),
        expiresAt: newExpiresAt.toISOString() // Extend expiration on each access
      } 
    }
  )
  
  return {
    valid: true,
    userId: session.userId,
    session: {
      createdAt: session.createdAt,
      authenticatedAt: session.authenticatedAt || session.createdAt,
      expiresAt: session.expiresAt,
      lastAccessedAt: session.lastAccessedAt,
      loginMethod: session.loginMethod || null,
      deviceFingerprint: session.deviceFingerprint || null,
    },
  }
}

/**
 * WHAT: Revoke public user session
 * WHY: Enable logout functionality
 * 
 * @param {string} token - Session token from cookie
 * @returns {Promise<boolean>} Success
 */
export async function revokePublicSession(token) {
  if (!token) return false
  
  const db = await getDb()
  const sessionsCollection = db.collection('publicSessions')
  
  const tokenHash = createHash('sha256').update(token).digest('hex')
  
  const result = await sessionsCollection.deleteOne({ tokenHash })
  
  if (result.deletedCount > 0) {
    logger.info('Public user session revoked', { tokenHash: tokenHash.substring(0, 8) + '...' })
    return true
  }
  
  return false
}

/**
 * WHAT: Revoke all sessions for a user
 * WHY: Enable "logout all devices" functionality
 * 
 * @param {string} userId - User UUID
 * @returns {Promise<number>} Number of sessions revoked
 */
export async function revokeAllUserSessions(userId, reason = 'revoked', { exceptToken } = {}) {
  const db = await getDb()
  const sessionsCollection = db.collection('publicSessions')
  
  // WHAT: End every live session of the user with a field-scoped $set, not a delete.
  // WHY: validatePublicSessionWithContext already refuses expiresAt <= now, and a $set
  //      keeps the record (when, why) instead of erasing it.
  const nowIso = new Date().toISOString()
  const result = await sessionsCollection.updateMany(
    {
      userId,
      expiresAt: { $gt: nowIso },
      // The session the person is using now stays (changing the password on /account).
      ...(exceptToken && { tokenHash: { $ne: createHash('sha256').update(exceptToken).digest('hex') } }),
    },
    { $set: { expiresAt: nowIso, revokedAt: nowIso, revokeReason: reason } }
  )
  
  logger.info('All public user sessions revoked', {
    userId,
    count: result.modifiedCount,
    reason,
  })
  
  return result.modifiedCount
}

/**
 * WHAT: Get public user from request cookie
 * WHY: Helper for API routes to check authentication
 * 
 * @param {Object} req - Next.js request object
 * @returns {Promise<Object|null>} User object if authenticated, null otherwise
 */
export async function getPublicUserFromRequest(req) {
  const sessionContext = await getPublicSessionFromRequest(req)
  return sessionContext?.user || null
}

/**
 * WHAT: Get public user plus session metadata from request cookie
 * WHY: Higher-assurance auth checks sometimes need session age, not just user identity
 *
 * @param {Object} req - Next.js request object
 * @returns {Promise<{user: Object, session: Object, token: string}|null>}
 */
export async function getPublicSessionFromRequest(req) {
  // WHAT: Parse session token from cookie header
  const cookieHeader = req.headers.cookie || ''
  const cookies = parseCookies(cookieHeader)
  
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) return null
  
  // WHAT: Validate session
  const sessionData = await validatePublicSession(token)
  if (!sessionData) return null
  
  // WHAT: Get user data
  const { findPublicUserById } = await import('./publicUsers.mjs')
  const user = await findPublicUserById(sessionData.userId)
  // WHAT: Choke point 2: a disabled user's session counts as no session.
  if (!user || isUserDisabled(user)) return null

  return {
    user,
    session: sessionData.session,
    token,
  }
}

/**
 * WHAT: When this user last really signed in, from the session that sent the request
 * WHY: An authorization code carries this time, so a later step can tell a new sign-in from an
 *      old session. Null when the session belongs to someone else or there is none.
 */
export async function getAuthTime(req, userId) {
  const current = await getPublicSessionFromRequest(req)
  if (!current || current.user.id !== userId) return null
  return current.session?.authenticatedAt || null
}

/**
 * WHAT: Set public session cookie
 * WHY: Helper to set cookie with correct security attributes
 * 
 * @param {Object} res - Next.js response object
 * @param {string} token - Session token
 */
export function setPublicSessionCookie(res, token) {
  // WHAT: Determine if we're in production based on multiple indicators
  // WHY: NODE_ENV might not be set in all environments, so check domain too
  const isProduction = process.env.NODE_ENV === 'production' || 
                      process.env.VERCEL_ENV === 'production' ||
                      process.env.VERCEL === '1' || // Vercel sets this automatically
                      (typeof window === 'undefined' && process.env.SSO_COOKIE_DOMAIN)
  
  // WHAT: Smart cookie domain detection
  // WHY: Always use .doneisbetter.com in production, even if env var not set
  let cookieDomain = process.env.SSO_COOKIE_DOMAIN
  if (!cookieDomain && (isProduction || process.env.VERCEL)) {
    cookieDomain = '.doneisbetter.com' // Default for production
  }
  
  const maxAge = SESSION_LIFETIME_MS / 1000 // Convert to seconds
  const sameSite = isProduction || cookieDomain ? 'None' : 'Lax'
  
  const cookieOptions = [
    `${SESSION_COOKIE_NAME}=${token}`,
    `Max-Age=${maxAge}`,
    `Path=/`,
    `HttpOnly`,
    `SameSite=${sameSite}`,
  ]
  
  // WHAT: Always set Secure and Domain in production
  // WHY: Required for cross-subdomain SSO to work
  if (isProduction || cookieDomain) {
    cookieOptions.push(`Secure`) // HTTPS only
    cookieOptions.push(`Domain=${cookieDomain}`) // Share across subdomains
  }
  
  // WHAT: Log the cookie attributes only, never the cookie itself.
  // WHY: This line used to log the first 100 characters of the Set-Cookie value, which is
  //      the cookie name plus the whole 64-character session token: anyone who could read
  //      the logs could sign in as that user (security-embargo issue 34).
  logger.info('Setting public session cookie', {
    event: 'sso_session_cookie_set',
    cookieDomain,
    isProduction: Boolean(isProduction),
    sameSite,
  })
  
  res.setHeader('Set-Cookie', cookieOptions.join('; '))
}

/**
 * WHAT: Clear public session cookie
 * WHY: Helper for logout functionality
 * 
 * @param {Object} res - Next.js response object
 */
export function clearPublicSessionCookie(res) {
  // WHAT: Determine if we're in production based on multiple indicators
  const isProduction = process.env.NODE_ENV === 'production' || 
                      process.env.VERCEL_ENV === 'production' ||
                      process.env.VERCEL === '1' ||
                      (typeof window === 'undefined' && process.env.SSO_COOKIE_DOMAIN)
  
  // WHAT: Smart cookie domain detection
  let cookieDomain = process.env.SSO_COOKIE_DOMAIN
  if (!cookieDomain && (isProduction || process.env.VERCEL)) {
    cookieDomain = '.doneisbetter.com' // Default for production
  }
  
  const sameSite = isProduction || cookieDomain ? 'None' : 'Lax'

  const cookieOptions = [
    `${SESSION_COOKIE_NAME}=`,
    `Max-Age=0`,
    `Path=/`,
    `HttpOnly`,
    `SameSite=${sameSite}`,
  ]
  
  if (isProduction || cookieDomain) {
    cookieOptions.push(`Secure`)
    cookieOptions.push(`Domain=${cookieDomain}`)
  }
  
  res.setHeader('Set-Cookie', cookieOptions.join('; '))
}

/**
 * deleteExpiredSessions
 * WHAT: Deletes sign-in sessions that have expired, of users and of the old admin sign-in.
 * WHY: The privacy policy promises it. The TTL indexes on `expiresAt` never fire, because the
 *      dates are stored as text. Called by the minute job; the query uses those same indexes.
 *      Nobody is signed out: an expired session is already refused everywhere.
 * @returns {Promise<number>} how many were deleted
 */
export async function deleteExpiredSessions(now = new Date()) {
  const db = await getDb()
  const expired = { expiresAt: { $lt: now.toISOString() } }
  const results = await Promise.all(['publicSessions', 'adminSessions'].map((name) => db.collection(name).deleteMany(expired)))
  const deletedCount = results.reduce((sum, result) => sum + result.deletedCount, 0)
  if (deletedCount > 0) logger.info('Expired sessions deleted', { event: 'expired_sessions_deleted', deletedCount })
  return deletedCount
}
