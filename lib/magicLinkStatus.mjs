/**
 * lib/magicLinkStatus.mjs — where a failed magic link lands
 *
 * WHAT: A magic link that cannot be used (expired, already used, unknown user, bad
 *       signature) redirects to the login page, which shows MAGIC_LINK_INVALID_MESSAGE
 *       through the GDS-rendered page. The message is the same for every cause, so it does
 *       not reveal which check failed.
 */

export const MAGIC_LINK_INVALID_MESSAGE = 'This sign-in link has expired, was already used, or is invalid. Sign in again or request a new link.'

export function magicLinkInvalidLoginPath() {
  return `/login?${new URLSearchParams({ error: 'magic_link_invalid' }).toString()}`
}
