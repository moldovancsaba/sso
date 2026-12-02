/**
 * pages/api/public/magic-login.js - Verify magic link token and log in public user
 * WHAT: Consumes magic link token, creates public session, redirects to user dashboard
 * WHY: Completes passwordless authentication flow for public users
 */

import { ensurePublicUserId, findPublicUserByEmail, setEmailVerified } from '../../../lib/publicUsers.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../lib/publicSessions.mjs'
import { isAccountDisabledError, accountDisabledLoginPath } from '../../../lib/userStatus.mjs'
import { resolveSafeRedirect } from '../../../lib/redirects.mjs'
import logger from '../../../lib/logger.mjs'
import crypto from 'crypto'
import { getDb } from '../../../lib/db.mjs'
import { strictRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import { timingSafeStringEqual } from '../../../lib/timingSafeCompare.mjs'

/**
 * Consume a public magic link token
 * WHAT: Validates token, marks as used, prevents replay
 * WHY: Mirrors admin consumeMagicToken for public users
 */
async function consumePublicMagicToken(token) {
  const SECRET = (process.env.SSO_PUBLIC_MAGIC_SECRET ?? process.env.PUBLIC_MAGIC_SECRET) || (process.env.SSO_JWT_SECRET ?? process.env.JWT_SECRET)
  if (!SECRET) {
    throw new Error('PUBLIC_MAGIC_SECRET or JWT_SECRET must be set')
  }

  // Parse token
  const [payloadB64, signatureB64] = token.split('.')
  if (!payloadB64 || !signatureB64) {
    throw new Error('Invalid token format')
  }

  // Verify signature
  const expectedSig = crypto
    .createHmac('sha256', SECRET)
    .update(payloadB64)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')

  if (!timingSafeStringEqual(signatureB64, expectedSig)) {
    throw new Error('Invalid token signature')
  }

  // Decode payload
  const payloadJson = Buffer.from(
    payloadB64.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  ).toString('utf8')
  const payload = JSON.parse(payloadJson)

  // Validate payload structure
  if (payload.typ !== 'public-magic') {
    throw new Error('Invalid token type')
  }

  // Check expiration
  const now = Math.floor(Date.now() / 1000)
  if (payload.exp < now) {
    throw new Error('Token expired')
  }

  // Check database for token usage
  const db = await getDb()
  const tokenDoc = await db.collection('publicMagicTokens').findOne({
    jti: payload.jti,
    email: payload.email,
  })

  if (!tokenDoc) {
    throw new Error('Token not found')
  }

  if (tokenDoc.usedAt) {
    throw new Error('Token already used')
  }

  // Mark token as used
  await db.collection('publicMagicTokens').updateOne(
    { jti: payload.jti },
    { $set: { usedAt: new Date() } }
  )

  return {
    email: payload.email,
    redirectUri: payload.redirectUri || null, // Extract redirect_uri from token
  }
}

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
    const { email, redirectUri: tokenRedirectUri } = await consumePublicMagicToken(token)

    // Find public user
    const user = await findPublicUserByEmail(email)

    if (!user) {
      logger.error('Magic token valid but public user not found', {
        event: 'public_magic_login_user_not_found',
        email,
      })
      return res.status(401).json({ error: 'Invalid or expired magic link' })
    }

    // WHAT: Create public session using user UUID (not MongoDB ObjectId)
    // WHY: createPublicSession expects UUID for consistency with other auth methods
    const normalizedUser = await ensurePublicUserId(user)
    const metadata = {
      ip: req.headers['x-forwarded-for'] || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
    }
    let sessionToken
    try {
      sessionToken = await createPublicSession(normalizedUser.id, metadata)
    } catch (sessionError) {
      // WHAT: A disabled account is sent to the login page with the plain message.
      if (isAccountDisabledError(sessionError)) return res.redirect(302, accountDisabledLoginPath())
      throw sessionError
    }

    // WHAT: Set secure session cookie using helper function
    // WHY: Ensures consistent cookie attributes (domain, secure, etc.) across all auth methods
    setPublicSessionCookie(res, sessionToken)

    // WHAT: Using a magic link proves inbox ownership, so record the email as verified.
    // WHY: This is the only verification path for password-registered users — no
    //      registration-time verification flow exists.
    if (normalizedUser.emailVerified !== true) {
      try {
        await setEmailVerified({ userId: normalizedUser.id })
      } catch (verifyError) {
        // A bookkeeping failure must not fail a login that already succeeded.
        logger.warn('Failed to mark email verified after magic login', {
          event: 'public_magic_login_verify_update_failed',
          userId: normalizedUser.id,
          error: verifyError.message,
        })
      }
    }

    // WHAT: Determine final redirect destination
    // WHY: User should return to where they originally requested authentication
    // Priority: return_to query param → redirect_uri from query → redirectUri from token → fallback
    const finalRedirect = await resolveSafeRedirect(
      [return_to, redirect_uri, tokenRedirectUri],
      '/', { surface: 'magic_login' })

    logger.info('Public magic login successful', {
      event: 'public_magic_login_success',
      userId: normalizedUser.id,
      email: user.email,
      redirect: finalRedirect,
    })

    // WHAT: Redirect to original destination after successful magic link login
    // WHY: User should return to where they requested authentication
    return res.redirect(302, finalRedirect)

  } catch (error) {
    logger.error('Public magic login error', {
      event: 'public_magic_login_error',
      error: error.message,
      stack: error.stack,
    })

    // Return user-friendly error page
    res.status(401).send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Magic Link Failed</title>
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              display: flex;
              align-items: center;
              justify-content: center;
              min-height: 100vh;
              margin: 0;
              background: linear-gradient(135deg, var(--mantine-color-blue-filled) 0%, var(--mantine-color-violet-filled) 100%);
              color: white;
            }
            .container {
              text-align: center;
              max-width: 500px;
              padding: 2rem;
            }
            h1 { margin-bottom: 1rem; }
            p { margin-bottom: 1.5rem; line-height: 1.6; }
            a {
              display: inline-block;
              padding: 0.75rem 1.5rem;
              background: color-mix(in srgb, white 20%, transparent);
              color: white;
              text-decoration: none;
              border-radius: 8px;
              transition: background 0.3s;
            }
            a:hover { background: color-mix(in srgb, white 30%, transparent); }
          </style>
        </head>
        <body>
          <div class="container">
            <h1>🔗 Invalid or Expired Magic Link</h1>
            <p>This magic link has expired, been used already, or is invalid.</p>
            <p>Please request a new magic link to sign in.</p>
            <a href="/login">← Back to Login</a>
          </div>
        </body>
      </html>
    `)
  }
}
