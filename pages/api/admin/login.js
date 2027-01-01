/**
 * pages/api/admin/login.js — Email + password admin login with security hardening
 * WHAT: Authenticates against MongoDB with rate limiting, CSRF protection, and audit logging.
 * WHY: Production-ready authentication with brute force protection and session revocation.
 */
import { findUserByEmail, ensureUserUuid, verifyAdminPassword, updateUserPassword, recordFinishedAdminSignIn } from '../../../lib/users.mjs'
import { setAdminSessionCookie, clearAdminSessionCookie, getCookie, decodeSessionToken } from '../../../lib/auth.mjs'
import { createSession, revokeSession } from '../../../lib/sessions.mjs'
import { logLoginSuccess, logLoginFailure, logLogout } from '../../../lib/logger.mjs'
import { adminLoginRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import { ensureCsrfToken } from '../../../lib/middleware/csrf.mjs'
import { shouldTriggerPin, findPendingPin, sendLoginPin } from '../../../lib/loginPin.mjs'

/**
 * getClientMetadata
 * WHAT: Extracts client metadata (IP, user-agent) from request.
 * WHY: Store metadata with session for audit trail and security monitoring.
 */
function getClientMetadata(req) {
  const forwardedFor = req.headers['x-forwarded-for']
  const ip = forwardedFor ? forwardedFor.split(',')[0].trim() : (req.socket?.remoteAddress || req.ip)
  return {
    ip,
    userAgent: req.headers['user-agent'] || null,
  }
}

export default async function handler(req, res) {
  if (req.method === 'POST') {
    // Apply stricter rate limiting to admin login endpoint (3 attempts vs 5 for public)
    // WHAT: Scoped to POST only.
    // WHY: This ran before the method branch, so DELETE (logout) spent the login budget and
    //      could itself be rejected with 429 — leaving a signed-in admin unable to sign out
    //      precisely after the failed login attempts that make signing out matter most.
    await applyRateLimiter(adminLoginRateLimiter, req, res)
    if (res.writableEnded) return // limit exceeded — 429 already sent

    // Ensure CSRF token is set for subsequent requests
    await new Promise((resolve) => ensureCsrfToken(req, res, resolve))
    
    try {
      const emailRaw = (req.body?.email || '').toString()
      const password = (req.body?.password || '').toString()

      if (!emailRaw || !password) {
        return res.status(400).json({ error: 'Email and password are required' })
      }

      const email = emailRaw.toLowerCase()
      const metadata = getClientMetadata(req)

      // Try to find user in DB (with alias support for 'admin' -> configured alias email)
      let user = await findUserByEmail(email)
      if (!user && email === 'admin') {
        const aliasEmail = process.env.SSO_ADMIN_ALIAS_EMAIL || 'sso@doneisbetter.com'
        const alias = await findUserByEmail(aliasEmail)
        if (alias) user = alias
      }

      // Validate credentials — supports bcrypt-hashed (current) and legacy plaintext-token
      // (pre-migration) stored passwords; a successful legacy-format match is transparently
      // rehashed to bcrypt below.
      const verification = user
        ? await verifyAdminPassword(user.password, password)
        : { valid: false, needsRehash: false }

      if (!verification.valid) {
        // Log failed login attempt
        logLoginFailure(email, 'invalid_credentials', metadata)

        // Brute force protection delay (still useful as last resort)
        await new Promise((r) => setTimeout(r, 800))
        return res.status(401).json({ error: 'Invalid credentials' })
      }

      // Ensure the user has a stable UUID identifier used across the system
      user = await ensureUserUuid(user)

      if (verification.needsRehash) {
        try {
          await updateUserPassword(user.id, password)
        } catch (rehashError) {
          // Non-fatal — this login already succeeded on the legacy password; the upgrade
          // to bcrypt will simply be retried on the next successful login.
          console.error('Failed to rehash legacy admin password:', rehashError.message)
        }
      }

      // WHAT: Random PIN verification for additional security. The count goes up only when the
      //       sign-in is finished, and a PIN that was asked for stays required until it is entered.
      const pinUser = { userId: user.id, userType: 'admin' }
      const loginCount = (user.loginCount || 0) + 1
      const pending = await findPendingPin(pinUser)

      if (await shouldTriggerPin(loginCount, { pending: Boolean(pending) })) {
        // A PIN that is still good was e-mailed a moment ago; do not send another one.
        if (!pending?.usable) {
          const delivery = await sendLoginPin({ ...pinUser, email: user.email })
          if (!delivery.sent) return res.status(delivery.status).json(delivery.body)
        }

        logLoginSuccess(user.id, user.email, user.role, { 
          ...metadata, 
          pinRequired: true,
          loginCount,
        })

        // Return special response indicating PIN is required
        return res.status(200).json({
          success: false, // Login not complete yet
          requiresPin: true,
          message: 'Please check your email for a verification PIN',
          email: user.email, // Send back for PIN verification
        })
      }

      // No PIN required - proceed with normal login
      // Create server-side session in MongoDB
      // WHAT: Admin session timeout set to 4 hours for security (Phase 4 hardening)
      // WHY: Shorter admin sessions reduce risk of stolen session tokens
      // NOTE: Sessions auto-extend on activity (sliding expiration)
      const { token, sessionId, expiresAt } = await createSession(
        user.id,
        user.email,
        user.role,
        4 * 60 * 60, // 4 hours (changed from 30 days for security)
        metadata
      )

      // Build cookie payload (contains session token for client)
      const tokenData = {
        token,
        expiresAt,
        userId: user.id,
        role: user.role,
      }
      const signedToken = Buffer.from(JSON.stringify(tokenData)).toString('base64')

      // Set secure cookie (4 hours to match session timeout)
      setAdminSessionCookie(res, signedToken, 4 * 60 * 60)
      await recordFinishedAdminSignIn(user.id)
      
      // Log successful login
      logLoginSuccess(user.id, user.email, user.role, { ...metadata, sessionId })

      return res.status(200).json({ 
        success: true, 
        message: 'Login successful',
        csrfToken: req.csrfToken, // Return CSRF token for client
      })
    } catch (error) {
      // Be explicit about DB configuration/availability to avoid ambiguous timeouts
      const msg = (error && (error.message || error.toString())) || ''
      if (msg.includes('MONGODB_URI is required')) {
        return res.status(503).json({ error: 'Service unavailable: database not configured' })
      }
      if (msg.includes('MongoServerSelectionError') || msg.toLowerCase().includes('server selection')) {
        return res.status(503).json({ error: 'Service unavailable: database unreachable' })
      }
      logLoginFailure('unknown', 'internal_error', { error: error.message })
      return res.status(500).json({ error: 'Internal server error' })
    }
  }

  if (req.method === 'DELETE') {
    try {
      // Extract session token from cookie
      const cookieName = (process.env.SSO_ADMIN_SESSION_COOKIE ?? process.env.ADMIN_SESSION_COOKIE) || 'admin-session'
      const adminSession = getCookie(req, cookieName)
      
      if (adminSession) {
        const tokenData = decodeSessionToken(adminSession)
        if (tokenData && tokenData.token) {
          // Revoke session server-side
          await revokeSession(tokenData.token, 'logout')
          
          // Log logout event
          logLogout(tokenData.userId, 'unknown', { reason: 'user_logout' })
        }
      }
      
      // Clear cookie regardless of session state
      clearAdminSessionCookie(res)
      return res.status(200).json({ success: true, message: 'Logged out successfully' })
    } catch (error) {
      logLoginFailure('unknown', 'logout_error', { error: error.message })
      return res.status(500).json({ error: 'Logout failed' })
    }
  }

  res.setHeader('Allow', 'POST, DELETE')
  return res.status(405).end(`Method ${req.method} Not Allowed`)
}

