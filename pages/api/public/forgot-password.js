/**
 * pages/api/public/forgot-password.js - Ask for a link to set a new password
 * WHAT: E-mails a one-time link to /reset-password. The password does not change until the link
 *       is used.
 * WHY: The answer is the same for every address, so it does not say whether an account exists.
 */

import { ensurePublicUserId, findPublicUserByEmail } from '../../../lib/publicUsers.mjs'
import { issue, isPasswordResetConfigured } from '../../../lib/passwordReset.mjs'
import { sendEmail } from '../../../lib/email.mjs'
import { sendAccountMail, MAIL_FAILED } from '../../../lib/accountMail.mjs'
import { buildPasswordResetEmail } from '../../../lib/emailTemplates.mjs'
import { getBaseUrl } from '../../../lib/baseUrl.mjs'
import { continuationFromBody, withContinuation } from '../../../lib/oauthContinuation.mjs'
import logger from '../../../lib/logger.mjs'
import { linkRateLimiter, mailRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import { isUserDisabled } from '../../../lib/userStatus.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(linkRateLimiter, req, res)
  if (res.writableEnded) return
  await applyRateLimiter(mailRateLimiter, req, res)
  if (res.writableEnded) return

  const { email } = req.body ?? {}
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required', message: 'Please enter your e-mail address.' })
  }

  if (!isPasswordResetConfigured()) {
    logger.error('Password reset has no signing secret', { event: 'forgot_password_not_configured' })
    return res.status(503).json(MAIL_FAILED)
  }

  const works = await sendAccountMail(async () => {
    const found = await findPublicUserByEmail(email.trim().toLowerCase())
    if (!found || isUserDisabled(found)) return false
    const user = await ensurePublicUserId(found)
    const { token } = await issue({ userType: 'public', userId: user.id, email: user.email })
    const link = withContinuation(`${getBaseUrl()}/reset-password?token=${encodeURIComponent(token)}`, continuationFromBody(req.body))
    await sendEmail({ to: user.email, ...buildPasswordResetEmail({ email: user.email, link }), category: 'password_reset' })
    return true
  })
  if (!works) return res.status(503).json(MAIL_FAILED)

  return res.status(200).json({
    success: true,
    message: 'If there is an account with this e-mail address, you will get a link to set a new password.',
  })
}
