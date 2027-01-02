/**
 * lib/emailOwnership.mjs — who owns the e-mail address of an account
 * WHAT: Sends the link that confirms an address, and records that the owner has used a link that
 *       was e-mailed to it.
 * WHY: `emailVerified: true` has one meaning: a person proved that the inbox is theirs. A missing
 *      value means that nobody has proved it yet; signing in goes on as before.
 */
import { getDb } from './db.mjs'
import { sendEmail } from './email.mjs'
import { buildConfirmEmail, buildPasswordRemovedEmail } from './emailTemplates.mjs'
import { getBaseUrl } from './baseUrl.mjs'
import { createPublicMagicToken } from './magic.mjs'
import { revokeAllUserSessions } from './publicSessions.mjs'
import { revokeUserRefreshTokens } from './oauth/tokens.mjs'
import { clearPendingPins } from './loginPin.mjs'
import logger from './logger.mjs'

const CONFIRM_TTL_SECONDS = Number(process.env.SSO_EMAIL_VERIFICATION_TOKEN_TTL) || 24 * 60 * 60

/** The page an e-mailed link opens. Nothing is used up before the person presses its button. */
export const magicLinkUrl = (token, kind = 'public') =>
  `${getBaseUrl()}/magic-link?kind=${kind}&token=${encodeURIComponent(token)}`

export async function sendConfirmationLink(user, redirectUri = null) {
  const { token } = await createPublicMagicToken({
    typ: 'email_verification', email: user.email, ttlSeconds: CONFIRM_TTL_SECONDS, redirectUri,
  })
  const hours = Math.max(1, Math.round(CONFIRM_TTL_SECONDS / 3600))
  await sendEmail({ to: user.email, ...buildConfirmEmail({ email: user.email, link: magicLinkUrl(token), hours }), category: 'email_verification' })
  logger.info('Confirmation link sent', { event: 'sso_email_confirmation_sent', userId: user.id })
}

/**
 * Records that the owner of the inbox is here.
 * @param {object} user - the stored account, with its id
 * @param {object} options
 * @param {boolean} options.keepPassword - false when the password may be somebody else's: then it is
 *        removed, every device is signed out and the owner gets an e-mail about it
 * @param {object} [options.set] - more fields of the account to store in the same write
 * @returns {Promise<{passwordRemoved: boolean}>}
 */
export async function confirmEmailOwner(user, { keepPassword, set = {} }) {
  const passwordRemoved = !keepPassword && Boolean(user.passwordHash)
  const now = new Date().toISOString()
  const db = await getDb()
  await db.collection('publicUsers').updateOne({ id: user.id }, {
    $set: {
      ...set,
      ...(user.emailVerified !== true && { emailVerified: true, emailVerifiedAt: now }),
      updatedAt: now,
    },
    ...(passwordRemoved && { $unset: { passwordHash: '' } }),
  })
  if (!passwordRemoved) return { passwordRemoved }

  await clearPendingPins({ userId: user.id, userType: 'public' })
  const sessionsRevoked = await revokeAllUserSessions(user.id, 'email_owner_confirmed')
  const refreshTokensRevoked = await revokeUserRefreshTokens(user.id, null, 'email_owner_confirmed')
  logger.info('Unconfirmed password removed', { event: 'sso_unconfirmed_password_removed', userId: user.id, sessionsRevoked, refreshTokensRevoked })
  try {
    await sendEmail({ to: user.email, ...buildPasswordRemovedEmail({ email: user.email, link: `${getBaseUrl()}/forgot-password` }), category: 'password_removed' })
  } catch (error) {
    logger.warn('Password notice not sent', { event: 'sso_password_notice_failed', userId: user.id, error: error.message })
  }
  return { passwordRemoved }
}
