/**
 * pages/api/admin/magic-login.js - Verify magic link token and log in admin
 * WHAT: Consumes magic link token, creates admin session, redirects to admin panel
 * WHY: Completes passwordless authentication flow for admins
 */

import { consumeMagicToken } from '../../../lib/magic.mjs'
import { findUserByEmail } from '../../../lib/users.mjs'
import { createSession } from '../../../lib/sessions.mjs'
import { setAdminSessionCookie } from '../../../lib/auth.mjs'
import { resolveSafeRedirect } from '../../../lib/redirects.mjs'
import logger from '../../../lib/logger.mjs'
import { magicLinkInvalidLoginPath } from '../../../lib/magicLinkStatus.mjs'
import { strictRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(strictRateLimiter, req, res)
  if (res.writableEnded) return

  try {
    const { token, redirect_uri, return_to } = req.query

    if (!token) {
      return res.status(400).json({ error: 'Token is required' })
    }

    // Consume the magic token (validates and marks as used)
    const result = await consumeMagicToken(token)
    
    if (!result.ok) {
      throw new Error(result.error || 'Invalid or expired magic link')
    }
    
    const { email, redirectUri: tokenRedirectUri } = result.payload

    // Find admin user
    const user = await findUserByEmail(email)

    if (!user) {
      logger.error('Magic token valid but admin not found', {
        event: 'magic_login_user_not_found',
        email,
      })
      return res.status(401).json({ error: 'Invalid or expired magic link' })
    }

    // Create admin session
    const { token: sessionToken, expiresAt } = await createSession(user.id, user.email, user.role)

    // WHAT: Set the session cookie via the shared helper, using the base64-JSON envelope
    //       format decodeSessionToken()/getAdminUser() expect.
    // WHY: This previously set the raw session token via cookie.serialize() — decodeSessionToken
    //      base64-decodes the cookie and JSON.parses it, which fails on a raw hex token, so
    //      sessions created via this magic-link flow silently never authenticated afterward.
    const tokenData = {
      token: sessionToken,
      expiresAt,
      userId: user.id,
      role: user.role,
    }
    const signedToken = Buffer.from(JSON.stringify(tokenData)).toString('base64')
    setAdminSessionCookie(res, signedToken, 7 * 24 * 60 * 60)

    // WHAT: Determine final redirect destination
    // WHY: User should return to where they originally requested authentication
    // Priority: return_to query param → redirect_uri from query → redirectUri from token → fallback
    const finalRedirect = await resolveSafeRedirect(
      [return_to, redirect_uri, tokenRedirectUri],
      '/admin', { surface: 'admin_magic_login' })

    logger.info('Admin magic login successful', {
      event: 'magic_login_success',
      userId: user.id,
      email: user.email,
      redirect: finalRedirect,
    })

    // Redirect to original destination
    return res.redirect(302, finalRedirect)

  } catch (error) {
    logger.error('Magic login error', {
      event: 'magic_login_error',
      error: error.message,
      stack: error.stack,
    })

    return res.redirect(302, magicLinkInvalidLoginPath())
  }
}
