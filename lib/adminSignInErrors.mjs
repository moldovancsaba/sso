/**
 * adminSignInProblem
 * WHAT: Turns a failed admin sign-in into a plain sentence and says whether it was about access.
 * WHY: The callback page showed the raw code or server text ("access_denied", "invalid_grant").
 *
 * @param {string} code - OAuth error code or the server's error text
 * @param {number} [status] - HTTP status when the server answered
 */
export function adminSignInProblem(code, status) {
  if (code === 'account_disabled') {
    return { noAccess: true, text: 'This account is disabled. Sign in with another account or contact an SSO admin.' }
  }
  if (code === 'access_denied' || status === 403) {
    return { noAccess: true, text: 'This account is not an SSO admin. Sign in with another account or ask an SSO admin for access.' }
  }
  return { noAccess: false, text: 'The sign-in did not finish. Please try again.' }
}
