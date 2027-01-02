/**
 * pages/api/public/login.js - Public user authentication
 * WHAT: Authenticates public users with email + password and optional PIN verification
 * WHY: Secure login for public users with random PIN verification for additional security
 */

import { ensurePublicUserId, INVALID_CREDENTIALS, passwordMatches, recordFinishedSignIn } from '../../../lib/publicUsers.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../lib/publicSessions.mjs'
import { shouldTriggerPin, findPendingPin, sendLoginPin } from '../../../lib/loginPin.mjs'
import { getDb } from '../../../lib/db.mjs'
import logger from '../../../lib/logger.mjs'
import { getUserLoginMethods } from '../../../lib/accountLinking.mjs'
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
    const { email, password } = req.body ?? {}

    // Validate input
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Email is required' })
    }

    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Password is required' })
    }

    const emailLower = email.trim().toLowerCase()

    const db = await getDb()
    const user = await db.collection('publicUsers').findOne({ email: emailLower })

    // One answer, after the same work, for an unknown address, a wrong password and an account
    // without a password.
    if (!(await passwordMatches(user, password))) {
      logger.warn('Public login: not accepted', { event: 'public_login_failed', userId: user?.id || null })
      return res.status(401).json(INVALID_CREDENTIALS)
    }

    // A new account waits until its address is confirmed. Accounts from before that rule have no
    // value here and sign in as always.
    if (user.emailVerified === false) {
      logger.warn('Public login: email not confirmed', { event: 'public_login_unverified', userId: user.id || null })
      return res.status(403).json({
        error: 'email_not_verified',
        message: 'Please confirm your e-mail address first. Open the link we sent you, or ask for a new one.',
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
