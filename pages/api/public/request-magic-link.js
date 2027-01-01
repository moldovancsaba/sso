/**
 * pages/api/public/request-magic-link.js - Request passwordless magic link for public users
 * WHAT: Generates and emails a magic link for one-click public user login
 * WHY: Provides convenient, secure authentication without passwords for public users
 */

import { findPublicUserByEmail } from '../../../lib/publicUsers.mjs'
import { getBaseUrl } from '../../../lib/baseUrl.mjs'
import { sendEmail } from '../../../lib/email.mjs'
import { sendAccountMail, MAIL_FAILED } from '../../../lib/accountMail.mjs'
import { buildMagicLinkEmail } from '../../../lib/emailTemplates.mjs'
import logger from '../../../lib/logger.mjs'
import crypto from 'crypto'
import { getDb } from '../../../lib/db.mjs'
import { linkRateLimiter, mailRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

/**
 * Create a magic link token for public users
 * WHAT: Generates HMAC-signed token with TTL
 * WHY: Reuses proven security pattern from admin magic links
 */
async function createPublicMagicToken(email, ttlSeconds = 900, redirectUri = null) {
  const SECRET = (process.env.SSO_PUBLIC_MAGIC_SECRET ?? process.env.PUBLIC_MAGIC_SECRET) || (process.env.SSO_JWT_SECRET ?? process.env.JWT_SECRET)
  if (!SECRET) {
    throw new Error('PUBLIC_MAGIC_SECRET or JWT_SECRET must be set')
  }

  const now = Math.floor(Date.now() / 1000)
  const exp = now + ttlSeconds
  const jti = crypto.randomBytes(16).toString('hex')

  const payload = {
    typ: 'public-magic',
    email,
    iat: now,
    exp,
    jti,
    ...(redirectUri && { redirectUri }), // Include redirect_uri if provided
  }

  const payloadJson = JSON.stringify(payload)
  const payloadB64 = Buffer.from(payloadJson, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')

  const signature = crypto
    .createHmac('sha256', SECRET)
    .update(payloadB64)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')

  const token = `${payloadB64}.${signature}`

  // Store token in MongoDB
  const db = await getDb()
  await db.collection('publicMagicTokens').insertOne({
    jti,
    email,
    createdAt: new Date(),
    exp: new Date(exp * 1000),
    usedAt: null,
  })

  // Create TTL index if not exists
  await db.collection('publicMagicTokens').createIndex(
    { exp: 1 },
    { expireAfterSeconds: 0 }
  )

  return {
    token,
    expiresAt: new Date(exp * 1000),
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(linkRateLimiter, req, res)
  if (res.writableEnded) return
  await applyRateLimiter(mailRateLimiter, req, res)
  if (res.writableEnded) return

  const { email, redirect_uri } = req.body ?? {}

  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required' })
  }

  const works = await sendAccountMail(async () => {
    const user = await findPublicUserByEmail(email.trim().toLowerCase())

    // WHAT: Block only an explicitly-unverified email; undefined counts as verified.
    // WHY: Matches the convention everywhere else (session.js, login.js, admin
    //      public-users listing): createPublicUser never sets the field. Ownership is still
    //      proven: the link only works from the recipient's inbox, and using it marks the
    //      email verified (see magic-login.js).
    if (!user || user.emailVerified === false) {
      logger.info('Magic link not sent', { event: 'public_magic_link_no_recipient' })
      return false
    }

    // Generate magic link token (15 minutes TTL)
    // Include redirect_uri in token so user returns to original site after login
    const redirect = typeof redirect_uri === 'string' ? redirect_uri : null
    const { token } = await createPublicMagicToken(user.email, 900, redirect)
    const magicLink = `${getBaseUrl()}/api/public/magic-login?token=${encodeURIComponent(token)}`
    const { subject, text } = buildMagicLinkEmail({ userType: 'public', email: user.email, magicLink })

    await sendEmail({ to: user.email, subject, text })
    logger.info('Public magic link sent', { event: 'public_magic_link_sent', userId: user.id || user._id.toString() })
    return true
  })
  if (!works) return res.status(503).json(MAIL_FAILED)

  // SECURITY: The same answer whether or not there is an account
  return res.status(200).json({
    success: true,
    message: 'If an account exists with this email, you will receive a magic link shortly'
  })
}
