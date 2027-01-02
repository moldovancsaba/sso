/**
 * pages/api/public/verify-pin.js - Verify public user login PIN
 * WHAT: Validates the PIN sent to public user's email during login
 * WHY: Confirms user identity and email ownership
 */

import { PIN_EXPIRED, verifyPin } from '../../../lib/loginPin.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../lib/publicSessions.mjs'
import { isAccountDisabledError, accountDisabledBody } from '../../../lib/userStatus.mjs'
import { ensurePublicUserId, findPublicUserByEmail, recordFinishedSignIn, setEmailVerified } from '../../../lib/publicUsers.mjs'
import logger from '../../../lib/logger.mjs'
import { pinRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(pinRateLimiter, req, res)
  if (res.writableEnded) return

  try {
    const { email, pin } = req.body

    // Validate input
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Email is required' })
    }

    if (!pin || typeof pin !== 'string') {
      return res.status(400).json({ error: 'PIN is required' })
    }

    const found = await findPublicUserByEmail(email.trim().toLowerCase())

    if (!found) {
      logger.warn('PIN verification: public user not found', { event: 'pin_verify_user_not_found' })
      return res.status(401).json(PIN_EXPIRED)
    }

    // The PIN is stored under the UUID (see pages/api/public/login.js), so make sure there is one.
    const user = await ensurePublicUserId(found)
    const result = await verifyPin({
      userId: user.id,
      pin: pin.trim(),
      userType: 'public',
    })

    if (!result.valid) {
      logger.warn('PIN verification failed', {
        event: 'pin_verify_failed',
        userId: user.id,
        error: result.error,
      })
      return res.status(401).json({
        error: result.error,
        message: result.message,
        attemptsLeft: result.attemptsLeft,
      })
    }

    // PIN verified successfully - create session
    const sessionToken = await createPublicSession(user.id, {
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
      authenticatedAt: new Date().toISOString(),
    })
    setPublicSessionCookie(res, sessionToken)
    await recordFinishedSignIn(user.id)
    // The code was e-mailed, so the address is the person's own.
    if (user.emailVerified !== true) await setEmailVerified({ userId: user.id })

    logger.info('Public user PIN login successful', {
      event: 'public_pin_login_success',
      userId: user.id,
    })

    return res.status(200).json({
      success: true,
      message: 'Login successful',
    })

  } catch (error) {
    if (isAccountDisabledError(error)) {
      return res.status(403).json(accountDisabledBody())
    }
    logger.error('Public PIN verification error', {
      event: 'pin_verify_error',
      error: error.message,
      stack: error.stack,
    })

    return res.status(500).json({
      error: 'An unexpected error occurred',
    })
  }
}
