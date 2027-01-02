/**
 * pages/api/public/request-magic-link.js - Request passwordless magic link for public users
 * WHAT: Generates and emails a magic link for one-click public user login
 * WHY: Provides convenient, secure authentication without passwords for public users
 */

import { findPublicUserByEmail } from '../../../lib/publicUsers.mjs'
import { createPublicMagicToken } from '../../../lib/magic.mjs'
import { magicLinkUrl } from '../../../lib/emailOwnership.mjs'
import { sendEmail } from '../../../lib/email.mjs'
import { sendAccountMail, MAIL_FAILED } from '../../../lib/accountMail.mjs'
import { buildMagicLinkEmail } from '../../../lib/emailTemplates.mjs'
import logger from '../../../lib/logger.mjs'
import { linkRateLimiter, mailRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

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

    // An address that nobody confirmed yet gets a link too: using it confirms the address.
    if (!user) {
      logger.info('Magic link not sent', { event: 'public_magic_link_no_recipient' })
      return false
    }

    // Generate magic link token (15 minutes TTL)
    // Include redirect_uri in token so user returns to original site after login
    const redirect = typeof redirect_uri === 'string' ? redirect_uri : null
    const { token } = await createPublicMagicToken({ email: user.email, redirectUri: redirect })
    const magicLink = magicLinkUrl(token)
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
