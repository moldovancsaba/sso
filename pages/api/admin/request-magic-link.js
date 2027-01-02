/**
 * pages/api/admin/request-magic-link.js - Request passwordless magic link for admin
 * WHAT: E-mails a one-time sign-in link to an admin
 * WHY: The answer is the same for every address, so it does not say whether an account exists.
 */

import { findUserByEmail } from '../../../lib/users.mjs'
import { createMagicToken } from '../../../lib/magic.mjs'
import { magicLinkUrl } from '../../../lib/emailOwnership.mjs'
import { sendEmail } from '../../../lib/email.mjs'
import { sendAccountMail } from '../../../lib/accountMail.mjs'
import { buildMagicLinkEmail } from '../../../lib/emailTemplates.mjs'
import logger from '../../../lib/logger.mjs'
import { strictRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(strictRateLimiter, req, res)
  if (res.writableEnded) return

  const { email, redirect_uri } = req.body ?? {}
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required' })
  }

  await sendAccountMail(async () => {
    const entered = email.trim().toLowerCase()
    const address = entered === 'admin' ? process.env.SSO_ADMIN_ALIAS_EMAIL || 'sso@doneisbetter.com' : entered
    const user = await findUserByEmail(address)
    if (!user) return false

    const { token, expiresAt } = await createMagicToken(user.email, 900, typeof redirect_uri === 'string' ? redirect_uri : null)
    const { subject, text } = buildMagicLinkEmail({ userType: 'admin', email: user.email, magicLink: magicLinkUrl(token, 'admin') })
    await sendEmail({ to: user.email, subject, text })
    logger.info('Admin magic link sent', { event: 'magic_link_sent', userId: user.id, expiresAt })
    return true
  })

  return res.status(200).json({
    success: true,
    message: 'If an admin account exists with this email, you will receive a magic link shortly'
  })
}
