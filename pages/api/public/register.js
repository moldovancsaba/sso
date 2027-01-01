// WHAT: Public user registration API endpoint
// WHY: Enable users to create accounts on the SSO service
// Strategic: This is the entry point for new users to join the SSO system
//
// Security (security-embargo issue 1): registration creates NEW accounts only. It used to
// attach a password to any existing account that had none (Google, Facebook or magic-link
// accounts) and then sign the caller in, which let anyone who knew such a user's e-mail
// become that user in every client app. An existing e-mail now gets one generic 409,
// whatever login methods the account has, with no write and no session.

import { createPublicUser } from '../../../lib/publicUsers.mjs'
import { createPublicSession, setPublicSessionCookie, getSessionRequestMetadata } from '../../../lib/publicSessions.mjs'
import { runCors } from '../../../lib/cors.mjs'
import logger from '../../../lib/logger.mjs'
import { findUserByEmail } from '../../../lib/accountLinking.mjs'
import { registerRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import { isAccountDisabledError, accountDisabledBody } from '../../../lib/userStatus.mjs'

export const ACCOUNT_EXISTS = Object.freeze({
  error: 'account_exists',
  message: 'An account with this e-mail already exists. Sign in, or use Forgot password to set a password.',
})

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * validateRegistration
 * WHAT: Field checks for the register body; returns a 400 body or null.
 * WHY: Non-string JSON values (numbers, objects) used to reach `.length` / `.trim()` and
 *      answer 500; they are a client error.
 */
function validateRegistration({ email, password, name }) {
  if (!email || !password || !name) {
    return { error: 'Missing required fields', message: 'Email, password, and name are required' }
  }
  if (typeof email !== 'string' || typeof password !== 'string' || typeof name !== 'string') {
    return { error: 'Invalid input', message: 'Email, password, and name must be text' }
  }
  if (!EMAIL_RE.test(email.trim())) {
    return { error: 'Invalid email', message: 'Please provide a valid email address' }
  }
  if (password.length < 8) {
    return { error: 'Password too weak', message: 'Password must be at least 8 characters long' }
  }
  if (name.trim().length < 2) {
    return { error: 'Invalid name', message: 'Name must be at least 2 characters long' }
  }
  return null
}

export default async function handler(req, res) {
  // WHAT: Enable CORS for cross-domain requests
  if (runCors(req, res)) return

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(registerRateLimiter, req, res)
  if (res.writableEnded) return

  try {
    const { email, password, name } = req.body ?? {}

    const invalid = validateRegistration({ email, password, name })
    if (invalid) return res.status(400).json(invalid)

    const normalizedEmail = email.trim().toLowerCase()

    // WHAT: An existing e-mail never changes the existing account.
    // WHY: Proof of ownership is never asked here, so this route may only create.
    const existing = await findUserByEmail(normalizedEmail)
    if (existing) {
      logger.info('register existing email', { event: 'sso_register_existing_email', userId: existing.id || null })
      return res.status(409).json(ACCOUNT_EXISTS)
    }

    let user
    try {
      user = await createPublicUser({ email: normalizedEmail, password, name })
    } catch (err) {
      // WHAT: Race: another request created the same e-mail between lookup and insert.
      if (/already exists/i.test(err?.message || '')) {
        logger.info('register existing email', { event: 'sso_register_existing_email', userId: null, race: true })
        return res.status(409).json(ACCOUNT_EXISTS)
      }
      throw err
    }

    const token = await createPublicSession(user.id, getSessionRequestMetadata(req))
    setPublicSessionCookie(res, token)

    logger.info('register created', { event: 'sso_register_created', userId: user.id })

    return res.status(201).json({
      success: true,
      message: 'Registration successful',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      },
    })
  } catch (err) {
    if (isAccountDisabledError(err)) {
      return res.status(403).json(accountDisabledBody())
    }
    logger.error('register error', { event: 'sso_register_error', errorName: err?.name || 'Error' })
    return res.status(500).json({
      error: 'Registration failed',
      message: 'An error occurred during registration. Please try again.',
    })
  }
}
