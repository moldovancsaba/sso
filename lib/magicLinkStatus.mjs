/**
 * lib/magicLinkStatus.mjs — what an e-mailed link answers when it cannot be used
 *
 * WHAT: One status and one sentence per cause, for the routes and for the page /magic-link.
 */

const LINK_PROBLEMS = {
  already_used: [410, 'This link was already used', 'A link works once. Sign in again, or ask for a new link.'],
  expired: [410, 'This link has expired', 'Sign in again, or ask for a new link.'],
  invalid_token: [400, 'This link does not work', 'Open the whole link from the e-mail, or ask for a new one.'],
}

/** The cause a person is told. Every other cause counts as a link that does not work. */
export const linkProblemCode = (error) => (Object.hasOwn(LINK_PROBLEMS, error) ? error : 'invalid_token')

export function linkProblem(error) {
  const code = linkProblemCode(error)
  const [status, title, message] = LINK_PROBLEMS[code]
  return { status, title, message, body: { error: code, message: `${title}. ${message}` } }
}

/**
 * Sends an old address of an e-mailed link to the page with the button, without using the link up.
 */
export function redirectToLinkPage(res, kind, { token, t, return_to: returnTo, redirect_uri: redirectUri }) {
  const params = new URLSearchParams({ kind, token: String(token || t || '') })
  const redirect = returnTo || redirectUri
  if (redirect) params.set('redirect', String(redirect))
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  return res.redirect(302, `/magic-link?${params}`)
}
