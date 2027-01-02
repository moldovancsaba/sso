/**
 * lib/auth.mjs — DB-backed admin session helpers (Pages Router)
 * WHAT: Validates the HttpOnly 'admin-session' cookie against database, fetches user from MongoDB.
 * WHY: Introduce multiple users with email+password while preserving simple cookie session model.
 * CRITICAL: Session validation now checks database state to enable revocation and proper expiration.
 */
import { findUserById } from './users.mjs'
import { validateSession } from './sessions.mjs'
import logger from './logger.mjs'
import { getDb } from './db.mjs'
import { ADMIN_SESSION_MAX_AGE_MS, isPublicSessionBoundToRequest, isWithinAdminSession } from './publicSessions.mjs'
import { validateRequestOrigin } from './middleware/csrf.mjs'
import { readSessionCookie, setSessionCookie, clearSessionCookie } from './sessionCookies.mjs'

const COOKIE_NAME = (process.env.SSO_ADMIN_SESSION_COOKIE ?? process.env.ADMIN_SESSION_COOKIE) || 'admin-session'
const DEFAULT_ADMIN_FRESH_AUTH_WINDOW_MS = parseInt(
  (process.env.SSO_ADMIN_FRESH_AUTH_WINDOW_MS ?? process.env.ADMIN_FRESH_AUTH_WINDOW_MS) || `${15 * 60 * 1000}`,
  10
)

/**
 * decodeSessionToken
 * Decodes base64 JSON session and validates expiration.
 * Token shape: { token: string; expiresAt: string; userId: string; role: 'admin'|'user'|'none' }
 */
export function decodeSessionToken(sessionToken) {
  try {
    const json = Buffer.from(sessionToken || '', 'base64').toString()
    const tokenData = JSON.parse(json)
    if (!tokenData?.token || !tokenData?.expiresAt || !tokenData?.userId || !tokenData?.role) return null
    const expiresAt = new Date(tokenData.expiresAt)
    const now = new Date()
    if (now > expiresAt) return null
    return tokenData
  } catch {
    return null
  }
}

/**
 * readAdminSessionCookie
 * WHAT: The decoded content of the admin-session cookie, or null. `value` is the cookie as sent.
 */
export function readAdminSessionCookie(req) {
  const { value, isOld } = readSessionCookie(req, COOKIE_NAME)
  if (!value) return null
  try {
    const tokenData = decodeSessionToken(decodeURIComponent(value))
    return tokenData && { tokenData, value, isOld }
  } catch {
    return null
  }
}

/**
 * setAdminSessionCookie
 * Sets the HttpOnly admin session cookie. Attributes: lib/sessionCookies.mjs.
 */
export function setAdminSessionCookie(res, signedToken, maxAgeSeconds = ADMIN_SESSION_MAX_AGE_MS / 1000) {
  setSessionCookie(res, COOKIE_NAME, encodeURIComponent(signedToken), Math.min(maxAgeSeconds, ADMIN_SESSION_MAX_AGE_MS / 1000))
}

/** Deletes the admin session cookie, including the one of earlier releases. */
export function clearAdminSessionCookie(res) {
  clearSessionCookie(res, COOKIE_NAME)
}

/**
 * getAdminUser
 * WHAT: Reads the admin-session cookie, validates it against database, then fetches the user.
 * WHY: Ensures sessions can be revoked and properly expired on the server side.
 * HOW: Validates both cookie expiration AND database session state.
 * 
 * Returns a sanitized AdminUser or null.
 */
export async function getAdminUser(req, res) {
  // WHAT: Read the cookie and check its own expiry, a quick check before the database.
  const cookie = readAdminSessionCookie(req)
  if (!cookie) return null
  const { tokenData } = cookie
  
  // WHAT: Validate session token against database
  // WHY: Ensures session hasn't been revoked and updates sliding expiration
  // CRITICAL: This fixes the 20-30 second logout issue by checking DB state
  const sessionValidation = await validateSession(tokenData.token)
  if (!sessionValidation.valid) {
    // Session is invalid, expired, or revoked in database
    return null
  }
  if (!isWithinAdminSession(sessionValidation.session)) return null

  // WHAT: Fetch user from database using the DB-verified session's userId
  // WHY: tokenData.userId is read from an unsigned, client-supplied cookie field —
  //      trusting it directly would let anyone with any valid session token swap in
  //      a different userId and be handed that user's identity. sessionValidation.session
  //      is the row the database actually associated with this token at creation time,
  //      so its userId is the one that can't be forged by editing the cookie.
  const user = await findUserById(sessionValidation.session.userId)
  if (!user) return null

  if (cookie.isOld && res) {
    setSessionCookie(res, COOKIE_NAME, cookie.value, Math.min(Date.parse(tokenData.expiresAt) - Date.now(), ADMIN_SESSION_MAX_AGE_MS) / 1000)
  }
  
  // Map DB user to AdminUser view model; permissions derived from role
  // Role-based permissions: admin gets full control; user is limited
  const adminPermissions = ['read', 'write', 'delete', 'manage-users', 'manage-orgs', 'manage-org-users']
  const userPermissions = ['read']
  const permissions = user.role === 'admin' ? adminPermissions : userPermissions
  return {
    id: user.id || user._id?.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    permissions,
  }
}

// Removed: isAuthenticated(), hasPermission(), and requireAdmin(). All three gated on
// getAdminUser alone — the legacy `admin-session` cookie that the current OAuth admin login
// never issues — so any endpoint adopting them would have rejected every real admin. None had
// a caller. Use resolveAdminIdentity() below, or requireUnifiedAdmin() for API routes.

/**
 * UNIFIED ADMIN SYSTEM FUNCTIONS
 * 
 * WHAT: Functions for checking admin permissions via appPermissions collection
 * WHY: Unify admin and public user systems - treat SSO Admin as OAuth client
 * HOW: Check appPermissions for 'sso-admin-dashboard' client access
 */

const ADMIN_CLIENT_ID = 'sso-admin-dashboard'

/**
 * getAdminPermission
 * WHAT: Check if a user has admin access via appPermissions
 * WHY: Unified permission system - admins are regular users with special permissions
 * HOW: Query appPermissions collection for SSO Admin client access
 * 
 * @param {string} userId - User ID to check
 * @returns {Promise<{role: string}|null>} Admin permission object or null
 */
export async function getAdminPermission(userId) {
  try {
    const db = await getDb()
    const appPermissionsCollection = db.collection('appPermissions')
    
    // WHAT: Query appPermissions for SSO Admin Dashboard access
    // WHY: Admin access is managed like any other OAuth client app
    const permission = await appPermissionsCollection.findOne({
      userId,
      clientId: ADMIN_CLIENT_ID,
      status: 'approved',
      hasAccess: true,
    })
    
    if (!permission) {
      return null
    }
    
    // WHAT: Return permission object with role
    // WHY: Handler needs role for authorization
    return {
      role: permission.role || 'user', // 'admin', 'user', or 'none'
      grantedAt: permission.grantedAt,
      grantedBy: permission.grantedBy,
    }
  } catch (error) {
    console.error('Error checking admin permission:', error)
    return null
  }
}

/**
 * readAdminGrant
 * WHAT: The signed-in user with the admin permission, and whether the admin time is over.
 * WHY: Callers that answer a person must tell "no access" from "please sign in again".
 *
 * @returns {Promise<{user: Object, session: Object, adminPermission: Object, ended: boolean}|null>}
 */
export async function readAdminGrant(req, res) {
  try {
    const { getPublicSessionFromRequest } = await import('./publicSessions.mjs')
    const publicSession = await getPublicSessionFromRequest(req, res)
    if (!publicSession) return null

    const adminPermission = await getAdminPermission(publicSession.user.id)
    if (!adminPermission) return null

    return {
      user: publicSession.user,
      session: publicSession.session,
      adminPermission,
      ended: !isWithinAdminSession(publicSession.session),
    }
  } catch (error) {
    console.error('Error checking public user admin access:', error)
    return null
  }
}

/**
 * resolveAdminIdentity
 * WHAT: Resolves the current admin identity from either supported session model.
 * WHY: Two models are live at once — the OAuth admin login (/admin → /admin/callback →
 *      complete-oauth-login) issues only a `public-session` cookie backed by an
 *      appPermissions admin grant, while pre-OAuth logins issued `admin-session`. Callers
 *      that checked just one of them rejected sessions the other half of the app accepts:
 *      /admin/activity's getServerSideProps checked only `admin-session` and bounced every
 *      OAuth-logged-in admin back to /admin, which promptly redirected them to /admin/activity
 *      again. One resolver so page gates and API gates cannot disagree.
 *
 * @returns {Promise<{model: string, user: Object, session: Object|null}|null>}
 */
export async function resolveAdminIdentity(req, res) {
  const unified = await readAdminGrant(req, res)

  if (unified && !unified.ended && unified.adminPermission?.role === 'admin') {
    return {
      model: 'unified-public-session',
      session: unified.session || null,
      user: {
        id: unified.user.id,
        email: unified.user.email,
        name: unified.user.name,
        role: unified.adminPermission.role,
        permissions: ['read', 'write', 'delete', 'manage-users', 'manage-orgs', 'manage-org-users'],
      },
    }
  }

  const legacyAdmin = await getAdminUser(req, res)
  if (legacyAdmin) {
    return { model: 'legacy-admin-session', session: null, user: legacyAdmin }
  }

  return null
}

export function isFreshAuthenticationTimestamp(timestamp, windowMs = DEFAULT_ADMIN_FRESH_AUTH_WINDOW_MS, now = new Date()) {
  if (!timestamp) return false

  const authenticatedAt = new Date(timestamp)
  if (Number.isNaN(authenticatedAt.getTime())) return false

  return now.getTime() - authenticatedAt.getTime() <= windowMs
}

export function hasBoundAdminSession(session, req) {
  return isPublicSessionBoundToRequest(session, req)
}

/**
 * requireUnifiedAdmin
 * WHAT: API route middleware for unified admin authentication
 * WHY: New admin endpoints use public sessions + appPermissions
 * HOW: Validates public session → checks admin permission → returns user
 * 
 * @param {Object} req - Next.js API request
 * @param {Object} res - Next.js API response
 * @returns {Promise<Object|null>} User object with admin permission, or null if error sent
 */
export async function requireUnifiedAdmin(req, res, options = {}) {
  // WHAT: Reject cross-origin state-changing requests before touching the session
  // WHY: The browser sends the session cookie with every request from the same site, so cookie
  //      presence alone doesn't prove the request came from a page we trust.
  const originCheck = validateRequestOrigin(req, { requireHeader: true })
  if (!originCheck.valid) {
    res.status(403).json({
      error: {
        code: 'FORBIDDEN',
        message: 'Request origin not allowed'
      }
    })
    return null
  }

  // WHAT: Get public user with admin permission check
  const result = await readAdminGrant(req, res)
  
  if (!result) {
    // WHAT: Return 401 if not logged in or no admin access
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Admin authentication required. Please login at https://sso.doneisbetter.com'
      }
    })
    return null
  }
  
  // WHAT: Check if user has admin role
  // WHY: Consolidated role system - only 'admin' role has access
  if (result.adminPermission.role !== 'admin') {
    res.status(403).json({
      error: {
        code: 'FORBIDDEN',
        message: 'Admin role required'
      }
    })
    return null
  }

  if (result.ended) {
    logger.info('Admin session has ended', { event: 'sso_admin_reauth_required', userId: result.user.id })
    res.status(401).json({
      error: {
        code: 'REAUTH_REQUIRED',
        message: 'Your admin session has ended. Please sign in again.',
      }
    })
    return null
  }

  const freshAuthWindowMs = options.freshAuthWindowMs || DEFAULT_ADMIN_FRESH_AUTH_WINDOW_MS
  const authenticatedAt = result.session?.authenticatedAt || result.session?.createdAt || null
  const shouldRequireBoundSession = options.requireBoundSession ?? options.requireFreshAuth ?? false
  const hasBoundSession = hasBoundAdminSession(result.session, req)

  if (options.requireFreshAuth && !isFreshAuthenticationTimestamp(authenticatedAt, freshAuthWindowMs)) {
    res.status(403).json({
      error: {
        code: 'REAUTH_REQUIRED',
        message: 'Recent authentication required for this action. Please sign in again and retry.',
      }
    })
    return null
  }

  if (shouldRequireBoundSession && !hasBoundSession) {
    res.status(403).json({
      error: {
        code: 'REAUTH_REQUIRED',
        message: 'Session assurance is no longer sufficient for this action. Please sign in again and retry.',
      }
    })
    return null
  }
  
  // WHAT: Return user with admin metadata
  // WHY: Handler needs user ID and role for authorization + audit trail
  return {
    id: result.user.id,
    email: result.user.email,
    name: result.user.name,
    role: result.adminPermission.role,
    authenticatedAt,
    freshAuthWindowMs,
    hasBoundSession,
    permissions: ['read', 'write', 'delete', 'manage-users', 'manage-orgs', 'manage-org-users'],
  }
}
