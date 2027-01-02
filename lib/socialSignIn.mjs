/**
 * lib/socialSignIn.mjs — which account a Google or Facebook sign-in belongs to
 * WHAT: One decision for both providers, and the writes that follow from it.
 * WHY: A provider account that is already connected always opens the same account. A new one is
 *      connected by e-mail address only when the person proved that the inbox is theirs.
 */
import { randomUUID } from 'crypto'
import { getDb } from './db.mjs'
import { sendEmail } from './email.mjs'
import { buildSocialLinkEmail } from './emailTemplates.mjs'
import { confirmEmailOwner, magicLinkUrl, sendConfirmationLink } from './emailOwnership.mjs'
import { createPublicMagicToken } from './magic.mjs'
import { ensurePublicUserId } from './publicUsers.mjs'
import { AccountDisabledError, isUserDisabled } from './userStatus.mjs'
import logger from './logger.mjs'

export const PROVIDER_NAMES = Object.freeze({ google: 'Google', facebook: 'Facebook' })
const LINK_TTL_SECONDS = 30 * 60

/**
 * @param {{provider: string, emailVerified: boolean}} profile
 * @returns {'login_existing'|'create'|'link'|'link_and_reset'|'confirm_by_email'}
 */
export function decideLink(profile, byProviderId, byEmail) {
  if (byProviderId) return 'login_existing'
  if (!byEmail) return 'create'
  // Only Google says whether the address was checked; Facebook profiles are never `emailVerified`.
  if (!profile.emailVerified) return 'confirm_by_email'
  return byEmail.emailVerified === true ? 'link' : 'link_and_reset'
}

const providerDoc = ({ providerId, email, name, picture, provider, emailVerified }, now) => ({
  id: providerId,
  email,
  name,
  picture: picture || null,
  ...(provider === 'google' && { emailVerified }),
  linkedAt: now,
  lastLoginAt: now,
})

/**
 * @param {{provider: 'google'|'facebook', providerId: string, email: string, name?: string, picture?: string, emailVerified: boolean}} profile
 * @param {object} [options]
 * @param {string|null} [options.redirectUri] - where an e-mailed link goes on to
 * @returns {Promise<{user: object, isNewUser: boolean} | {confirmByEmail: true}>}
 * @throws {AccountDisabledError} before anything is written
 */
export async function signInWithProvider(profile, { redirectUri = null } = {}) {
  const { provider, providerId } = profile
  const email = profile.email.trim().toLowerCase()
  const users = (await getDb()).collection('publicUsers')
  const byProviderId = await users.findOne({ [`socialProviders.${provider}.id`]: providerId })
  const byEmail = byProviderId ? null : await users.findOne({ email })
  const decision = decideLink(profile, byProviderId, byEmail)
  const now = new Date().toISOString()

  if (decision === 'create') {
    const user = {
      id: randomUUID(),
      email,
      name: profile.name || email.split('@')[0],
      status: 'active',
      emailVerified: profile.emailVerified,
      socialProviders: { [provider]: providerDoc(profile, now) },
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    }
    await users.insertOne(user)
    logger.info('Social sign-in', { event: 'sso_social_link_decision', provider, decision, userId: user.id })
    if (!user.emailVerified) {
      // The sign-in goes on without it; the account page can send the link again.
      await sendConfirmationLink(user, redirectUri).catch((error) =>
        logger.warn('Confirmation link not sent', { event: 'sso_email_confirmation_failed', userId: user.id, error: error.message }))
    }
    return { user, isNewUser: true }
  }

  const found = byProviderId || byEmail
  if (isUserDisabled(found)) throw new AccountDisabledError()
  const user = await ensurePublicUserId(found)
  logger.info('Social sign-in', { event: 'sso_social_link_decision', provider, decision, userId: user.id })

  if (decision === 'login_existing') {
    await users.updateOne({ id: user.id }, { $set: { [`socialProviders.${provider}.lastLoginAt`]: now, lastLoginAt: now } })
  } else if (decision === 'confirm_by_email') {
    await sendLinkRequest(user, profile, redirectUri)
    return { confirmByEmail: true }
  } else {
    await confirmEmailOwner(user, {
      keepPassword: decision === 'link',
      set: { [`socialProviders.${provider}`]: providerDoc(profile, now), lastLoginAt: now },
    })
  }
  return { user: await users.findOne({ id: user.id }), isNewUser: false }
}

// The e-mail goes to the address stored on the account. The provider profile stays in the database.
async function sendLinkRequest(user, profile, redirectUri) {
  const providerName = PROVIDER_NAMES[profile.provider]
  const { token } = await createPublicMagicToken({
    typ: 'social_link',
    email: user.email,
    ttlSeconds: LINK_TTL_SECONDS,
    redirectUri,
    claims: { provider: profile.provider },
    data: { userId: user.id, profile },
  })
  await sendEmail({ to: user.email, ...buildSocialLinkEmail({ email: user.email, providerName, link: magicLinkUrl(token) }), category: 'social_link' })
  logger.info('Connection link sent', { event: 'sso_social_link_confirmation_sent', provider: profile.provider, userId: user.id })
}

/**
 * Connects the provider account after the person used the e-mailed link.
 * @param {object} user - the stored account the link was sent to
 * @param {{userId: string, profile: object}} data - what sendLinkRequest stored
 * @returns {Promise<boolean>} false when it cannot be connected any more
 */
export async function connectProvider(user, data) {
  const { userId, profile } = data ?? {}
  if (!profile || user.id !== userId) return false
  const { provider, providerId } = profile
  const users = (await getDb()).collection('publicUsers')
  const taken = await users.findOne({ [`socialProviders.${provider}.id`]: providerId })
  if (taken && taken.id !== user.id) return false

  await confirmEmailOwner(user, {
    keepPassword: user.emailVerified !== false,
    set: { [`socialProviders.${provider}`]: providerDoc(profile, new Date().toISOString()) },
  })
  logger.info('Provider connected', { event: 'sso_social_link_confirmed', provider, userId: user.id })
  return true
}
