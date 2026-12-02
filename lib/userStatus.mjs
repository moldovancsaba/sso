/**
 * lib/userStatus.mjs — the one account-status rule
 *
 * WHAT: A public user is blocked exactly when `status === 'disabled'`.
 * WHY: The admin console could set `status: 'disabled'`, but nothing read it, so a
 *      "disabled" user kept signing in, kept existing sessions and kept refreshing tokens
 *      (security-embargo issue 35). The rule is enforced at three choke points:
 *      session creation (`createPublicSession`), session read
 *      (`getPublicSessionFromRequest`) and the token endpoint (both user grants).
 *
 * The predicate is deliberately an equality check, never "not active": older documents
 * and some creation paths have no `status` at all, and they must keep working.
 */

export const ACCOUNT_DISABLED_MESSAGE = 'This account is disabled. Contact the service that invited you.'

export function isUserDisabled(user) {
  return user?.status === 'disabled'
}

export class AccountDisabledError extends Error {
  constructor() {
    super(ACCOUNT_DISABLED_MESSAGE)
    this.name = 'AccountDisabledError'
    this.code = 'account_disabled'
  }
}

export function isAccountDisabledError(err) {
  return err instanceof AccountDisabledError || err?.code === 'account_disabled'
}

/**
 * accountDisabledLoginPath
 * WHAT: Where redirect-style sign-in routes (Google, Facebook, magic link) send a disabled
 *       user: the login page with the plain message, keeping the OAuth request if any.
 */
export function accountDisabledLoginPath(oauthRequest = null) {
  const params = new URLSearchParams({ error: 'account_disabled' })
  if (oauthRequest) params.set('oauth_request', oauthRequest)
  return `/login?${params.toString()}`
}

export function accountDisabledBody() {
  return { error: 'account_disabled', message: ACCOUNT_DISABLED_MESSAGE }
}
