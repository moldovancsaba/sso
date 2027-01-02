/**
 * lib/loginErrors.mjs — the `?error=` codes the login page understands
 *
 * WHAT: Redirect-style sign-in routes send the user to `/login?error=<code>`; the page shows
 *       the message for a known code and nothing for any other value.
 */
import { ACCOUNT_DISABLED_MESSAGE } from './userStatus.mjs'
import { MAGIC_LINK_INVALID_MESSAGE } from './magicLinkStatus.mjs'
import { withContinuation } from './oauthContinuation.mjs'

const socialMessages = (provider, name) => [
  [`${provider}_cancelled`, `You stopped the sign-in with ${name}. Try again, or sign in another way.`],
  [`${provider}_invalid_state`, `The sign-in with ${name} took too long or was opened twice. Please try again.`],
  [`${provider}_no_email`, `${name} did not give us your e-mail address. Allow it, or sign in another way.`],
  [`${provider}_failed`, `The sign-in with ${name} did not work. Please try again.`],
]

const LOGIN_ERROR_MESSAGES = new Map([
  ['account_disabled', ACCOUNT_DISABLED_MESSAGE],
  ['magic_link_invalid', MAGIC_LINK_INVALID_MESSAGE],
  ['admin_sign_in_again', 'For your safety, the admin pages close 12 hours after you sign in. Please sign in again.'],
  ['not_admin', 'This account has no access to the admin pages.'],
  ...socialMessages('google', 'Google'),
  ...socialMessages('facebook', 'Facebook'),
])

export function loginErrorMessage(code) {
  return LOGIN_ERROR_MESSAGES.get(code) ?? null
}

/** Where a sign-in route sends the person when it stops: the login page, keeping the app they came from. */
export function loginErrorPath(code, oauthRequest = null) {
  return withContinuation(`/login?error=${code}`, { oauthRequest })
}
