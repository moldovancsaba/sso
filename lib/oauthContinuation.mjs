/**
 * lib/oauthContinuation.mjs — keep the app a person came from while they sign in
 * WHAT: Turns the `oauth_request` of the login page back into an authorize address, and adds the
 *       continuation to links between the sign-in pages. Runs in the browser and on the server.
 */

const AUTHORIZE_PARAMS = [
  'response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'nonce', 'prompt', 'provider', 'login_hint',
]

/**
 * authorizeUrlFrom
 * WHAT: `/api/oauth/authorize?…` for an oauth_request, or null when it cannot be read.
 * WHY: prompt=login is never passed on. The authorize route always shows the login form for it,
 *      so after a sign-in the person would be asked again without end. Other prompt values
 *      (consent, select_account) still have a meaning after the sign-in.
 */
export function authorizeUrlFrom(oauthRequest) {
  if (!oauthRequest || typeof oauthRequest !== 'string') return null
  try {
    const bytes = Uint8Array.from(atob(oauthRequest.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
    const request = JSON.parse(new TextDecoder().decode(bytes))
    if (!request?.client_id) return null
    const params = new URLSearchParams()
    for (const key of AUTHORIZE_PARAMS) {
      if (request[key] && !(key === 'prompt' && request[key] === 'login')) params.set(key, request[key])
    }
    if (request.code_challenge) {
      params.set('code_challenge', request.code_challenge)
      params.set('code_challenge_method', request.code_challenge_method || 'S256')
    }
    return `/api/oauth/authorize?${params}`
  } catch {
    return null
  }
}

/** Adds `oauth_request` or `redirect` to the address of another sign-in page. */
export function withContinuation(path, { oauthRequest, redirect } = {}) {
  const [key, value] = oauthRequest ? ['oauth_request', oauthRequest] : ['redirect', redirect]
  if (!value) return path
  return `${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`
}

/**
 * The continuation a sign-in page sent along with a form.
 * Both values only travel on; they are checked again where they are used.
 */
export function continuationFromBody(body) {
  const text = (value) => (typeof value === 'string' && value.length <= 4000 ? value : undefined)
  return { oauthRequest: text(body?.oauth_request), redirect: text(body?.redirect) }
}

/** Where a person goes after an e-mailed link: back to the app, or null. */
export const afterSignIn = ({ oauthRequest, redirect } = {}) => authorizeUrlFrom(oauthRequest) || redirect || null
