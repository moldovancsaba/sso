/**
 * lib/emailTemplates.mjs — Plain text email templates
 * WHAT: Centralized email template builder for all user types and email purposes.
 * WHY: Consistency, reusability, and easy updates to email content across the application.
 *
 * Only templates with a caller live here.
 */

/**
 * getUserTypeLabel
 * WHAT: Returns human-readable label for user type.
 * WHY: Email text should be clear about the account type being managed.
 *
 * @param {string} userType - 'admin' | 'public' | 'org'
 * @returns {string} - Human-readable label
 */
function getUserTypeLabel(userType) {
  switch (userType) {
    case 'admin': return 'Admin'
    case 'public': return 'User'
    case 'org': return 'Organization'
    default: return 'Account'
  }
}

/**
 * buildLoginPinEmail
 * WHAT: Builds email containing 6-digit PIN for login verification.
 * WHY: Random security check to verify email ownership and prevent unauthorized access.
 *
 * @param {Object} params
 * @param {string} params.userType - 'admin' | 'public' | 'org'
 * @param {string} params.email - Recipient email address
 * @param {string} params.pin - 6-digit PIN code
 * @returns {Object} - { subject, text }
 */
export function buildLoginPinEmail({ userType, email, pin }) {
  const typeLabel = getUserTypeLabel(userType)

  const subject = `Your ${typeLabel} Login Verification Code`

  // WHAT: Plain text email with PIN and expiry info
  // WHY: User needs PIN to complete login; must act quickly (5 minutes)
  const text = `Hello,

You are attempting to log in to your ${typeLabel} account (${email}).

For security purposes, please enter this verification code to complete your login:

${pin}

This code will expire in 5 minutes and can only be used once.
You have 3 attempts to enter the correct code.

If you did not attempt to log in, please ignore this email and consider changing your password.

---
${(process.env.SSO_EMAIL_FROM_NAME ?? process.env.EMAIL_FROM_NAME) || 'SSO Service'}
This is an automated message. Please do not reply to this email.`

  return { subject, text }
}

/**
 * buildMagicLinkEmail
 * WHAT: Builds email containing passwordless magic link for one-click login.
 * WHY: Provides convenient, secure authentication without remembering passwords.
 *
 * @param {Object} params
 * @param {string} params.userType - 'admin' | 'public' | 'org'
 * @param {string} params.email - Recipient email address
 * @param {string} params.magicLink - Full magic link URL
 * @returns {Object} - { subject, text }
 */
export function buildMagicLinkEmail({ userType, email, magicLink }) {
  const typeLabel = getUserTypeLabel(userType)

  const subject = `Your ${typeLabel} Login Link`

  // WHAT: Email with magic link and security warnings
  // WHY: User needs one-click login; security awareness is critical
  const text = `Hello,

You requested a passwordless login link for your ${typeLabel} account (${email}).

Click the link below to log in instantly:

${magicLink}

⚠️ IMPORTANT:
- This link will expire in 15 minutes
- It can only be used once
- Do not share this link with anyone
- If you didn't request this, ignore this email

For your security:
- We will never ask you to share this link
- The link only works from your email address
- After using it once, you'll need to request a new one

If you did not request this login link, your account is still secure. Simply ignore this email.

---
${(process.env.SSO_EMAIL_FROM_NAME ?? process.env.EMAIL_FROM_NAME) || 'SSO Service'}
This is an automated message. Please do not reply to this email.`

  return { subject, text }
}

/**
 * buildPasswordResetEmail
 * WHAT: Builds the e-mail with the one-time link to set a new password.
 *
 * @param {Object} params
 * @param {string} params.email - Recipient email address
 * @param {string} params.link - Full link to /reset-password
 * @returns {Object} - { subject, text }
 */
export function buildPasswordResetEmail({ email, link }) {
  const subject = 'Set a new password'
  const text = `Hello,

Someone asked for a new password for the account ${email}.

Open this link to set a new password:

${link}

The link works once and for 15 minutes. Your old password keeps working until you set a new one.

If you did not ask for this, you can ignore this e-mail. Nothing has changed.

---
${(process.env.SSO_EMAIL_FROM_NAME ?? process.env.EMAIL_FROM_NAME) || 'SSO Service'}
This is an automated message. Please do not reply to this email.`

  return { subject, text }
}

const withFooter = (text) => `Hello,

${text}

---
${(process.env.SSO_EMAIL_FROM_NAME ?? process.env.EMAIL_FROM_NAME) || 'SSO Service'}
This is an automated message. Please do not reply to this email.`

/** The link that confirms the address of an account. */
export function buildConfirmEmail({ email, link, hours }) {
  return {
    subject: 'Confirm your e-mail address',
    text: withFooter(`Someone created an account with the address ${email}, or asked for this link again.

If this was you, open this link to confirm the address and sign in:

${link}

The link works once and for ${hours} ${hours === 1 ? 'hour' : 'hours'}.

If this was not you, do not open the link. You can ignore this e-mail.`),
  }
}

/** For a person who fills in the registration form with an address that has an account. */
export function buildAccountExistsEmail({ email, loginLink, resetLink }) {
  return {
    subject: 'You already have an account',
    text: withFooter(`Someone tried to create an account with the address ${email}. There is one already, and nothing has changed in it.

Sign in here:

${loginLink}

If you do not know your password, set a new one here:

${resetLink}

If this was not you, you can ignore this e-mail.`),
  }
}

/** The link that connects a Google or Facebook account to an account that exists. */
export function buildSocialLinkEmail({ email, providerName, link }) {
  return {
    subject: `Connect ${providerName} to your account`,
    text: withFooter(`Someone signed in with a ${providerName} account that uses the address ${email}. You have an account with this address already.

If this was you, open this link to connect ${providerName} to your account and sign in:

${link}

The link works once and for 30 minutes.

If this was not you, do not open the link. Nothing has changed in your account.`),
  }
}

/** Tells a person why the password does not work any more. */
export function buildPasswordRemovedEmail({ email, link }) {
  return {
    subject: 'Your password was removed',
    text: withFooter(`You signed in to the account ${email}. Its password was set before anyone had confirmed this e-mail address, so we removed it and signed out the other devices.

You can go on signing in the way you just did. If you want a password, set a new one here:

${link}`),
  }
}
