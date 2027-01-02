/**
 * pages/api/public/register.js - Create an account
 * WHAT: Creates the account and e-mails the link that confirms the address. An address that has an
 *       account already gets an e-mail that says so, and the account does not change.
 * WHY: Only the owner of the inbox learns whether there is an account, so the answer is the same.
 *      The person is signed in by the link.
 */
import { createPublicUser, passwordMatches } from '../../../lib/publicUsers.mjs'
import { findUserByEmail } from '../../../lib/accountLinking.mjs'
import { sendConfirmationLink } from '../../../lib/emailOwnership.mjs'
import { sendEmail } from '../../../lib/email.mjs'
import { sendAccountMail, MAIL_FAILED } from '../../../lib/accountMail.mjs'
import { buildAccountExistsEmail } from '../../../lib/emailTemplates.mjs'
import { getBaseUrl } from '../../../lib/baseUrl.mjs'
import { afterSignIn, continuationFromBody, withContinuation } from '../../../lib/oauthContinuation.mjs'
import { isUserDisabled } from '../../../lib/userStatus.mjs'
import { runCors } from '../../../lib/cors.mjs'
import { registerRateLimiter, mailRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import logger from '../../../lib/logger.mjs'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * validateRegistration
 * WHAT: Field checks for the register body; returns a 400 body or null.
 * WHY: Non-string JSON values (numbers, objects) used to reach `.length` / `.trim()` and
 *      answer 500; they are a client error.
 */
function validateRegistration({ email, password, name }) {
  if (!email || !password || !name) {
    return { error: 'Missing required fields', message: 'Email, password, and name are required' }
  }
  if (typeof email !== 'string' || typeof password !== 'string' || typeof name !== 'string') {
    return { error: 'Invalid input', message: 'Email, password, and name must be text' }
  }
  if (!EMAIL_RE.test(email.trim())) {
    return { error: 'Invalid email', message: 'Please provide a valid email address' }
  }
  if (password.length < 8) {
    return { error: 'Password too weak', message: 'Password must be at least 8 characters long' }
  }
  if (name.trim().length < 2) {
    return { error: 'Invalid name', message: 'Name must be at least 2 characters long' }
  }
  return null
}

/** @returns {Promise<boolean>} false when there is no one to write to */
async function registerOrExplain(existing, { email, password, name }, continuation) {
  if (!existing) {
    const user = await createPublicUser({ email, password, name })
    logger.info('register created', { event: 'sso_register_created', userId: user.id })
    await sendConfirmationLink(user, afterSignIn(continuation))
    return true
  }

  // Creating an account hashes a password once; so does this.
  const samePassword = await passwordMatches(existing, password)
  logger.info('register existing email', { event: 'sso_register_existing_email', userId: existing.id || null })
  if (isUserDisabled(existing)) return false
  if (samePassword && existing.emailVerified === false) {
    await sendConfirmationLink(existing, afterSignIn(continuation))
    return true
  }
  const page = (path) => withContinuation(`${getBaseUrl()}${path}`, continuation)
  await sendEmail({
    to: existing.email,
    ...buildAccountExistsEmail({ email: existing.email, loginLink: page('/login'), resetLink: page('/forgot-password') }),
    category: 'account_exists',
  })
  return true
}

export default async function handler(req, res) {
  // WHAT: Enable CORS for cross-domain requests
  if (runCors(req, res)) return

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(registerRateLimiter, req, res)
  if (res.writableEnded) return

  const { email, password, name } = req.body ?? {}
  const invalid = validateRegistration({ email, password, name })
  if (invalid) return res.status(400).json(invalid)

  await applyRateLimiter(mailRateLimiter, req, res)
  if (res.writableEnded) return

  let existing
  try {
    existing = await findUserByEmail(email)
  } catch (error) {
    logger.error('register error', { event: 'sso_register_error', errorName: error?.name || 'Error' })
    return res.status(500).json({ error: 'Registration failed', message: 'Something went wrong. Please try again.' })
  }

  const works = await sendAccountMail(() =>
    registerOrExplain(existing, { email: email.trim().toLowerCase(), password, name }, continuationFromBody(req.body)))
  if (!works) return res.status(503).json(MAIL_FAILED)

  return res.status(202).json({ status: 'check_email', message: 'Check your e-mail to continue.' })
}
