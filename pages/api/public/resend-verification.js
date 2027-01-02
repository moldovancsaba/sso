/**
 * pages/api/public/resend-verification.js - Send the link that confirms an e-mail address again
 * WHY: The answer is the same for every address, so it does not say whether an account exists.
 */
import { ensurePublicUserId, findPublicUserByEmail } from '../../../lib/publicUsers.mjs'
import { sendConfirmationLink } from '../../../lib/emailOwnership.mjs'
import { sendAccountMail, MAIL_FAILED } from '../../../lib/accountMail.mjs'
import { afterSignIn, continuationFromBody } from '../../../lib/oauthContinuation.mjs'
import { isUserDisabled } from '../../../lib/userStatus.mjs'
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

  const { email } = req.body ?? {}
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required', message: 'Please enter your e-mail address.' })
  }

  const works = await sendAccountMail(async () => {
    const user = await findPublicUserByEmail(email)
    if (!user || user.emailVerified === true || isUserDisabled(user)) return false
    await sendConfirmationLink(await ensurePublicUserId(user), afterSignIn(continuationFromBody(req.body)))
    return true
  })
  if (!works) return res.status(503).json(MAIL_FAILED)

  return res.status(200).json({
    success: true,
    message: 'If this address still has to be confirmed, you will get a link.',
  })
}
