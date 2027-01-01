/**
 * pages/api/public/login.js - Public user authentication
 * WHAT: Authenticates public users with email + password and optional PIN verification
 * WHY: Secure login for public users with random PIN verification for additional security
 * Enhanced: Provides helpful guidance for social-only accounts
 */

import { ensurePublicUserId, recordFinishedSignIn } from '../../../lib/publicUsers.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../lib/publicSessions.mjs'
import { shouldTriggerPin, findPendingPin, sendLoginPin } from '../../../lib/loginPin.mjs'
import { getDb } from '../../../lib/db.mjs'
import logger from '../../../lib/logger.mjs'
import bcrypt from 'bcryptjs'
import { getUserLoginMethods, canLoginWithPassword } from '../../../lib/accountLinking.mjs'
import { loginRateLimiter, loginAddressRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import { isUserDisabled, isAccountDisabledError, accountDisabledBody } from '../../../lib/userStatus.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(loginAddressRateLimiter, req, res)
  if (res.writableEnded) return
  await applyRateLimiter(loginRateLimiter, req, res)
  if (res.writableEnded) return

  try {
    const { email, password } = req.body

    // Validate input
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Email is required' })
    }

    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Password is required' })
    }

    const emailLower = email.trim().toLowerCase()

    // Find user WITH password hash for verification
    const db = await getDb()
    const user = await db.collection('publicUsers').findOne({ email: emailLower })

    if (!user) {
      logger.warn('Public login: user not found', {
        event: 'public_login_failed',
      })
      // Generic error to prevent email enumeration
      return res.status(401).json({ error: 'Invalid email or password' })
    }

    // WHAT: Check if user can login with password
    // WHY: User might have social-only account - provide helpful guidance
    const hasPassword = canLoginWithPassword(user)
    
    if (!hasPassword) {
      // WHAT: User has social login only - guide them to correct login method
      // WHY: Better UX than generic "wrong password" error
      const loginMethods = getUserLoginMethods(user)
      
      logger.warn('Login attempted with password for social-only account', {
        event: 'public_login_social_only',
        userId: user.id || user._id.toString(),
        availableMethods: loginMethods,
      })
      
      // WHAT: Build helpful error message listing available login methods
      let loginMethodsText = []
      if (loginMethods.includes('facebook')) loginMethodsText.push('Facebook')
      if (loginMethods.includes('google')) loginMethodsText.push('Google')
      
      const methodsList = loginMethodsText.join(' or ')
      
      return res.status(401).json({
        error: 'Password not set',
        message: `This account was created with ${methodsList}. Please login with ${methodsList}, or use Forgot password to set a password.`,
        availableLoginMethods: loginMethods,
      })
    }

    // Verify password (bcrypt)
    const isValidPassword = await bcrypt.compare(password, user.passwordHash)

    if (!isValidPassword) {
      logger.warn('Public login: invalid password', {
        event: 'public_login_failed',
        userId: user._id.toString(),
      })
      return res.status(401).json({ error: 'Invalid email or password' })
    }

    // Check if email is verified (treat undefined as verified for backward compatibility)
    if (user.emailVerified === false) {
      logger.warn('Public login: email not verified', {
        event: 'public_login_unverified',
        userId: user._id.toString(),
      })
      return res.status(403).json({ 
        error: 'Please verify your email address before logging in'
      })
    }

    // WHAT: A disabled account gets no session (and no PIN e-mail).
    // WHY: Answered only after the password matched, so the status is not revealed to
    //      someone without the password (security-embargo issue 35).
    if (isUserDisabled(user)) {
      logger.warn('session refused', { event: 'sso_session_refused_disabled', userId: user.id || null })
      return res.status(403).json(accountDisabledBody())
    }

    // WHAT: Ensure user has UUID identifier (for backward compatibility with old users)
    // WHY: PINs and sessions use the UUID as userId, not the MongoDB ObjectId
    Object.assign(user, await ensurePublicUserId(user))

    // WHAT: Random PIN verification for additional security. The count goes up only when the
    //       sign-in is finished, and a PIN that was asked for stays required until it is entered.
    const pinUser = { userId: user.id, userType: 'public' }
    const loginCount = (user.loginCount || 0) + 1
    const pending = await findPendingPin(pinUser)

    if (await shouldTriggerPin(loginCount, { pending: Boolean(pending) })) {
      // A PIN that is still good was e-mailed a moment ago; do not send another one.
      if (!pending?.usable) {
        const delivery = await sendLoginPin({ ...pinUser, email: user.email })
        if (!delivery.sent) return res.status(delivery.status).json(delivery.body)
      }

      logger.info('Public login PIN required', { event: 'public_login_pin_required', userId: user.id, loginCount })

      return res.status(200).json({
        success: false, // Login not complete yet
        requiresPin: true,
        message: 'Please check your email for a verification PIN',
      })
    }

    // Create session with UUID
    const sessionToken = await createPublicSession(user.id, {
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
      authenticatedAt: new Date().toISOString(),
    })
    setPublicSessionCookie(res, sessionToken)
    await recordFinishedSignIn(user.id)

    logger.info('Public login successful', {
      event: 'public_login_success',
      userId: user.id,
      loginCount,
      loginMethod: 'password',
      availableMethods: getUserLoginMethods(user),
    })

    return res.status(200).json({
      success: true,
      message: 'Login successful',
    })

  } catch (error) {
    if (isAccountDisabledError(error)) {
      return res.status(403).json(accountDisabledBody())
    }
    logger.error('Public login error', {
      event: 'public_login_error',
      error: error.message,
      stack: error.stack,
    })

    return res.status(500).json({
      error: 'An unexpected error occurred',
    })
  }
}
