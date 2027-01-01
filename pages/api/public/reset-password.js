/**
 * pages/api/public/reset-password.js - Set a new password with an e-mailed link
 * WHAT: Uses up the one-time token, saves the password and signs the user out everywhere.
 * WHY: Nothing is used up by opening the link, only by saving, so a mail scanner that opens
 *      links does no harm.
 */

import { consume, invalidateByUser } from '../../../lib/passwordReset.mjs'
import { findPublicUserById, resetPassword, setEmailVerified } from '../../../lib/publicUsers.mjs'
import { revokeAllUserSessions } from '../../../lib/publicSessions.mjs'
import { revokeUserRefreshTokens } from '../../../lib/oauth/tokens.mjs'
import { clearPendingPins } from '../../../lib/loginPin.mjs'
import { isUserDisabled } from '../../../lib/userStatus.mjs'
import logger from '../../../lib/logger.mjs'
import { linkRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

const INVALID = Object.freeze({
  error: 'invalid_or_expired',
  message: 'This link has expired or was already used. Ask for a new one.',
})

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(linkRateLimiter, req, res)
  if (res.writableEnded) return

  const { token, newPassword } = req.body ?? {}
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'weak_password', message: 'The password must be at least 8 characters.' })
  }

  let reset
  try {
    reset = await consume(token)
  } catch {
    return res.status(400).json(INVALID)
  }

  try {
    const user = reset.userType === 'public' ? await findPublicUserById(reset.userId) : null
    if (!user || isUserDisabled(user)) return res.status(400).json(INVALID)

    await resetPassword({ userId: user.id, newPlainPassword: newPassword })
    // The link proves that the e-mail address is the user's own.
    if (user.emailVerified !== true) await setEmailVerified({ userId: user.id })
    await clearPendingPins({ userId: user.id, userType: 'public' })
    await invalidateByUser(user.id)
    const sessionsRevoked = await revokeAllUserSessions(user.id, 'password_reset')
    await revokeUserRefreshTokens(user.id, null, 'password_reset')

    logger.info('Password set with an e-mailed link', { event: 'password_reset_done', userId: user.id, sessionsRevoked })
    return res.status(200).json({ success: true, sessionsRevoked })
  } catch (error) {
    logger.error('Password reset error', { event: 'password_reset_error', error: error.message })
    return res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please ask for a new link.' })
  }
}
