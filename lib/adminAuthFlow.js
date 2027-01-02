const DEFAULT_ADMIN_REDIRECT_PATH = '/admin/dashboard'

// WHAT: The OAuth client this admin console itself signs in with.
export const ADMIN_CLIENT_ID = 'sso-admin-dashboard'

const CODE_VERIFIER_KEY = 'sso-admin-code-verifier'
const CHANGE_NOT_SAVED_KEY = 'sso-admin-change-not-saved'

function isServerRuntime() {
  return typeof window === 'undefined'
}

function bytesToBase64(bytes) {
  let binary = ''

  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }

  return btoa(binary)
}

function base64ToBytes(value) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }

  return bytes
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlEncode(value) {
  if (isServerRuntime()) {
    return Buffer.from(value, 'utf8').toString('base64url')
  }

  return bytesToBase64Url(new TextEncoder().encode(value))
}

function base64UrlDecode(value) {
  if (isServerRuntime()) {
    return Buffer.from(value, 'base64url').toString('utf8')
  }

  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padding = '='.repeat((4 - (normalized.length % 4)) % 4)
  return new TextDecoder().decode(base64ToBytes(`${normalized}${padding}`))
}

export function sanitizeAdminRedirectPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) {
    return DEFAULT_ADMIN_REDIRECT_PATH
  }

  try {
    const url = new URL(value, 'http://localhost')
    const redirectPath = `${url.pathname}${url.search}${url.hash}`

    if (!redirectPath.startsWith('/admin') || redirectPath.startsWith('/admin/callback') || redirectPath === '/admin') {
      return DEFAULT_ADMIN_REDIRECT_PATH
    }

    return redirectPath
  } catch {
    return DEFAULT_ADMIN_REDIRECT_PATH
  }
}

export function encodeAdminLoginState({ nonce, redirectPath } = {}) {
  return base64UrlEncode(JSON.stringify({
    nonce: nonce || Math.random().toString(36).slice(2),
    redirectPath: sanitizeAdminRedirectPath(redirectPath),
  }))
}

export function decodeAdminLoginState(value) {
  if (typeof value !== 'string' || !value) {
    return null
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(value))
    return {
      nonce: decoded?.nonce || null,
      redirectPath: sanitizeAdminRedirectPath(decoded?.redirectPath),
    }
  } catch {
    return null
  }
}

/** S256 challenge of a PKCE code verifier (RFC 7636). */
export async function codeChallengeOf(verifier) {
  return bytesToBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

/**
 * startAdminPkce
 * WHAT: Makes a new code verifier, keeps it in this browser tab and returns its challenge.
 * WHY: Only the tab that began the sign-in can finish it. Throws when the tab cannot keep it.
 */
export async function startAdminPkce() {
  const verifier = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)))
  window.sessionStorage.setItem(CODE_VERIFIER_KEY, verifier)
  return codeChallengeOf(verifier)
}

/** The code verifier of this tab, usable once; null when the sign-in began somewhere else. */
export function takeAdminCodeVerifier() {
  try {
    const verifier = window.sessionStorage.getItem(CODE_VERIFIER_KEY)
    window.sessionStorage.removeItem(CODE_VERIFIER_KEY)
    return verifier
  } catch {
    return null
  }
}

export function buildAdminLoginUrl(redirectPath, { reauth = false } = {}) {
  const params = new URLSearchParams({
    redirect: sanitizeAdminRedirectPath(redirectPath),
  })

  if (reauth) {
    params.set('reauth', '1')
  }

  return `/admin?${params.toString()}`
}

export function getCurrentAdminPath() {
  if (typeof window === 'undefined') {
    return DEFAULT_ADMIN_REDIRECT_PATH
  }

  return sanitizeAdminRedirectPath(
    `${window.location.pathname}${window.location.search}${window.location.hash}`
  )
}

export function redirectToAdminLogin(redirectPath, { reauth = false } = {}) {
  if (typeof window !== 'undefined') {
    window.location.assign(buildAdminLoginUrl(redirectPath, { reauth }))
  }
}

// WHAT: Remembers, for this browser tab only, that a change was refused by the forced sign-in.
// WHY: The page reloads after the sign-in, so without this the admin sees no sign that the change
//      was lost. AdminPageHeader reads it once and shows the message.
function rememberChangeNotSaved() {
  try {
    window.sessionStorage.setItem(CHANGE_NOT_SAVED_KEY, '1')
  } catch {
    // Storage can be blocked; the sign-in must still work.
  }
}

export function takeChangeNotSaved() {
  try {
    const found = window.sessionStorage.getItem(CHANGE_NOT_SAVED_KEY) === '1'
    window.sessionStorage.removeItem(CHANGE_NOT_SAVED_KEY)
    return found
  } catch {
    return false
  }
}

/** True when the server would refuse a change from this /api/admin/session answer's session. */
export function needsFreshAdminSignIn(sessionData) {
  return Boolean(sessionData?.auth?.requiresRecentAuth || sessionData?.auth?.requiresBoundSession)
}

// WHAT: Placeholder strings that carry no information about what actually went wrong.
// WHY: Several API routes return {error: '<generic placeholder>', message: '<real detail>'} —
//      the real detail was going unread because a string `error` field was always preferred
//      outright. Treating these specific strings as "no better than absent" lets a genuine
//      detail elsewhere in the payload take priority instead.
const GENERIC_ERROR_MESSAGES = new Set([
  'Internal server error',
  'An unexpected error occurred',
  'An error occurred',
  'An error occurred. Please try again later.',
])

function getErrorMessage(response, data, fallback) {
  const errorField = typeof data?.error === 'string' ? data.error : null
  const nestedErrorMessage = typeof data?.error?.message === 'string' ? data.error.message : null
  const messageField = typeof data?.message === 'string' ? data.message : null
  const descriptionField = typeof data?.error_description === 'string' ? data.error_description : null

  if (errorField && !GENERIC_ERROR_MESSAGES.has(errorField)) {
    return errorField
  }

  if (nestedErrorMessage) {
    return nestedErrorMessage
  }

  if (messageField && messageField !== errorField) {
    return messageField
  }

  if (descriptionField) {
    return descriptionField
  }

  if (errorField) {
    return errorField
  }

  return fallback || `Request failed: ${response.status}`
}

export async function fetchAdminJson(input, init = {}, options = {}) {
  const response = await fetch(input, {
    credentials: 'include',
    ...init,
  })

  const data = await response.json().catch(() => null)
  const errorCode = data?.error?.code || data?.code || null

  if (response.status === 401 || (response.status === 403 && errorCode === 'REAUTH_REQUIRED')) {
    const error = new Error(getErrorMessage(response, data, 'Authentication required'))
    error.code = errorCode || 'UNAUTHORIZED'
    error.data = data
    error.redirected = options.redirectOnAuthFailure !== false

    if (error.redirected) {
      if ((init.method || 'GET').toUpperCase() !== 'GET') rememberChangeNotSaved()
      redirectToAdminLogin(getCurrentAdminPath(), { reauth: errorCode === 'REAUTH_REQUIRED' })
    }

    throw error
  }

  if (!response.ok) {
    const error = new Error(getErrorMessage(response, data))
    error.code = errorCode || 'REQUEST_FAILED'
    error.data = data
    error.redirected = false
    throw error
  }

  return data
}

/**
 * revokeAllSessions
 * WHAT: Ends the caller's session under both supported models. Does not navigate.
 * WHY: Two session models are live at once — see resolveAdminIdentity in lib/auth.mjs. Signing
 *      out of one leaves the other valid, which is not a logout. Every logout path in the app
 *      calls this so none of them can cover only half again: the admin pages used to clear only
 *      `admin-session` (a cookie the OAuth admin login never sets), and /logout used to pair the
 *      public call with `/api/users/logout`, which has been a 410 tombstone for several releases.
 *      Calling the endpoint for a model you are not using is harmless — it clears a cookie you
 *      do not have and returns 200.
 *
 * @throws {Error} only when *no* endpoint could be reached at all.
 */
export async function revokeAllSessions() {
  const results = await Promise.allSettled([
    fetch('/api/public/logout', { method: 'POST', credentials: 'include' }),
    fetch('/api/admin/login', { method: 'DELETE', credentials: 'include' }),
  ])

  // Only a transport failure on *both* means nothing was revoked; either endpoint answering
  // (even with an error status) has already cleared its cookie.
  if (results.every((result) => result.status === 'rejected')) {
    throw new Error('Logout failed. Please try again.')
  }
}

/**
 * logoutAdmin
 * WHAT: revokeAllSessions, then back to the admin entry point.
 */
export async function logoutAdmin() {
  await revokeAllSessions()
  window.location.href = '/admin'
}

export function isAuthRedirectError(error) {
  return Boolean(error?.redirected)
}
