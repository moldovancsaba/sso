/**
 * lib/magicLinkStatus.mjs — where a failed magic link lands
 *
 * WHAT: A magic link that cannot be used (expired, already used, unknown user, bad
 *       signature) redirects to the login page, or to the admin sign-in page for an admin
 *       link. Both show MAGIC_LINK_INVALID_MESSAGE. The message is the same for every cause, so it does
 *       not reveal which check failed.
 */

export const MAGIC_LINK_INVALID_MESSAGE = 'This sign-in link has expired, was already used, or is invalid. Sign in again or request a new link.'

export function magicLinkInvalidLoginPath() {
  return '/login?error=magic_link_invalid'
}

// WHAT: Admin links land on /admin, whose sign-in continues to the dashboard.
// WHY: A sign-in on plain /login ends on /account.
export function magicLinkInvalidAdminPath() {
  return '/admin?error=magic_link_invalid'
}
