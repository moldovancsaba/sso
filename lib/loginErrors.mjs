/**
 * lib/loginErrors.mjs — the `?error=` codes the login page understands
 *
 * WHAT: Redirect-style sign-in routes send the user to `/login?error=<code>`; the page shows
 *       the message for a known code and nothing for any other value.
 */
import { ACCOUNT_DISABLED_MESSAGE } from './userStatus.mjs'
import { MAGIC_LINK_INVALID_MESSAGE } from './magicLinkStatus.mjs'

const LOGIN_ERROR_MESSAGES = new Map([
  ['account_disabled', ACCOUNT_DISABLED_MESSAGE],
  ['magic_link_invalid', MAGIC_LINK_INVALID_MESSAGE],
])

export function loginErrorMessage(code) {
  return LOGIN_ERROR_MESSAGES.get(code) ?? null
}
