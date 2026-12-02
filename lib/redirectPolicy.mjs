/**
 * lib/redirectPolicy.mjs — the one place that decides where a user may be sent
 *
 * WHAT: Every post-login, post-register, post-logout, magic-link and OIDC-logout redirect
 *       is decided here (security-embargo issue 2).
 *       1. Syntax rules, always enforced: only https: (and http: to localhost / 127.0.0.1
 *          outside production); no backslash, no control character, at most 2,048 chars.
 *          These close a DOM XSS (`javascript://localhost/%0a...` passed the old page
 *          checks) and `/\evil.com` open redirects.
 *       2. Origin allowlist: the sso origin plus the origins of the registered
 *          redirect_uris of every ACTIVE OAuth client (cached 60 s). Mode from
 *          SSO_REDIRECT_POLICY: `log` (default) logs `sso_redirect_would_block` and keeps the
 *          surface's previous rule; `enforce` refuses.
 *       3. OIDC logout: exact match against the named active client's
 *          post_logout_redirect_uris.
 * WHY: Redirect safety used to be decided in four places with three different rules, none of
 *      which checked the scheme or knew the client registry.
 *
 * The policy never throws to the caller: an internal error means "refuse".
 */
import { getDb } from './db.mjs'
import { getBaseUrl } from './baseUrl.mjs'
import logger from './logger.mjs'

export const MAX_TARGET_LENGTH = 2048
const ORIGIN_CACHE_MS = 60_000

export function redirectPolicyMode(env = process.env) {
  return String(env.SSO_REDIRECT_POLICY || '').trim().toLowerCase() === 'enforce' ? 'enforce' : 'log'
}

function isProductionRuntime(env = process.env) {
  return env.NODE_ENV === 'production'
}

function hasBadChars(value) {
  return /[\u0000-\u001f\u007f\\]/.test(value)
}

function decodeOnce(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * checkSyntax
 * @returns {string|{url: URL}} a refusal reason, or the parsed URL
 */
export function checkSyntax(raw, base = getBaseUrl(), env = process.env) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_TARGET_LENGTH) return 'invalid_url'
  // WHAT: Checked on the raw value and once more after one round of percent-decoding.
  // WHY: `%0a` and `%5c` arrive encoded in page parameters and are decoded by the page.
  if (hasBadChars(raw) || hasBadChars(decodeOnce(raw))) return 'bad_chars'
  let url
  try {
    url = new URL(raw, base)
  } catch {
    return 'invalid_url'
  }
  const devLocal = !isProductionRuntime(env)
    && url.protocol === 'http:'
    && ['localhost', '127.0.0.1'].includes(url.hostname)
  if (url.protocol !== 'https:' && !devLocal) {
    // The configured sso base itself is trusted whatever its scheme (http on a local server).
    let baseOrigin = null
    try { baseOrigin = new URL(base).origin } catch { /* ignore */ }
    if (!(url.origin === baseOrigin && url.protocol === 'http:')) return 'bad_scheme'
  }
  if (url.username || url.password) return 'bad_chars'
  return { url }
}

let originCache = { at: 0, origins: null, clients: null }

async function loadActiveClients() {
  const now = Date.now()
  if (originCache.clients && now - originCache.at < ORIGIN_CACHE_MS) return originCache
  const db = await getDb()
  const clients = await db.collection('oauthClients')
    .find({ status: 'active' }, { projection: { _id: 0, client_id: 1, redirect_uris: 1, post_logout_redirect_uris: 1, status: 1 } })
    .toArray()
  const origins = new Set()
  for (const c of clients) {
    for (const uri of [...(c.redirect_uris || []), ...(c.post_logout_redirect_uris || [])]) {
      try { origins.add(new URL(uri).origin) } catch { /* ignore malformed registrations */ }
    }
  }
  originCache = { at: now, origins, clients }
  return originCache
}

export async function getRegisteredOrigins() {
  return (await loadActiveClients()).origins
}

export function __resetRedirectPolicyCacheForTests() {
  originCache = { at: 0, origins: null, clients: null }
}

function refuse(reason, fallback, { surface, origin = null, clientId = null, enforced = true } = {}) {
  logger.warn('redirect blocked', { event: 'sso_redirect_blocked', reason, origin, surface, client_id: clientId || undefined })
  return { allowed: false, target: fallback, reason, enforced }
}

function allow(target, enforced = true) {
  return { allowed: true, target, enforced }
}

function safeOrigin(raw) {
  try { return new URL(raw).origin } catch { return null }
}

/**
 * evaluateRedirect
 * @param {string} raw target from a page parameter, magic link or token
 * @param {object} [opts]
 * @param {string} [opts.fallback='/account']
 * @param {string} [opts.surface] login | register | logout | magic_login | admin_magic_login
 * @param {(url: URL) => boolean} [opts.legacyAllowed] the surface's previous rule; in log
 *        mode an unregistered origin is let through only when this still allows it, so the
 *        log week never widens what was accepted before.
 * @returns {Promise<{allowed:boolean,target:string,reason?:string,enforced:boolean}>}
 */
export async function evaluateRedirect(raw, { fallback = '/account', surface = 'unknown', legacyAllowed = null } = {}) {
  try {
    const base = getBaseUrl()
    const s = checkSyntax(raw, base)
    if (typeof s === 'string') return refuse(s, fallback, { surface })
    const { url } = s
    const baseOrigin = new URL(base).origin
    if (url.origin === baseOrigin) return allow(url.href)

    const origins = await getRegisteredOrigins()
    if (origins.has(url.origin)) return allow(url.href)

    if (redirectPolicyMode() === 'enforce') return refuse('not_registered', fallback, { surface, origin: url.origin })

    if (typeof legacyAllowed === 'function' && legacyAllowed(url)) {
      logger.warn('redirect would block', { event: 'sso_redirect_would_block', origin: url.origin, surface })
      return allow(url.href, false)
    }
    return refuse('not_registered', fallback, { surface, origin: url.origin })
  } catch (err) {
    logger.error('redirect policy error', { event: 'sso_redirect_policy_error', surface, error_class: err?.name || 'Error' })
    return { allowed: false, target: fallback, reason: 'policy_error', enforced: true }
  }
}

/**
 * evaluateLogoutRedirect
 * WHAT: OIDC RP-initiated logout. Exact match against the named active client's
 *       post_logout_redirect_uris. In log mode a target on a registered origin of that client
 *       (or, without a known client, of any active client) is still followed and logged.
 *       Anything else goes to '/'.
 */
export async function evaluateLogoutRedirect(raw, clientId) {
  const surface = 'oidc_logout'
  try {
    const s = checkSyntax(raw, getBaseUrl())
    if (typeof s === 'string') return refuse(s, '/', { surface, clientId })
    const { url } = s
    const { clients, origins } = await loadActiveClients()
    const client = typeof clientId === 'string' && clientId ? clients.find((c) => c.client_id === clientId) : null
    if (client && (client.post_logout_redirect_uris || []).includes(raw)) return allow(raw)

    if (redirectPolicyMode() === 'log') {
      const clientOrigins = client
        ? new Set([...(client.redirect_uris || []), ...(client.post_logout_redirect_uris || [])].map(safeOrigin).filter(Boolean))
        : origins
      if (clientOrigins.has(url.origin)) {
        logger.warn('redirect would block', { event: 'sso_redirect_would_block', origin: url.origin, surface, client_id: clientId || undefined })
        return allow(raw, false)
      }
    }
    return refuse('logout_not_exact', '/', { surface, origin: url.origin, clientId })
  } catch (err) {
    logger.error('redirect policy error', { event: 'sso_redirect_policy_error', surface, error_class: err?.name || 'Error' })
    return { allowed: false, target: '/', reason: 'policy_error', enforced: true }
  }
}

/**
 * validatePostLogoutRedirectUris
 * WHAT: Same rules as redirect_uris for the new per-client post_logout_redirect_uris list.
 */
export function validatePostLogoutRedirectUris(list, env = process.env) {
  if (list === undefined || list === null) return []
  if (!Array.isArray(list)) throw new Error('post_logout_redirect_uris must be an array')
  for (const uri of list) {
    if (typeof uri !== 'string' || hasBadChars(uri)) throw new Error(`Invalid post_logout_redirect_uri: ${uri}`)
    let url
    try { url = new URL(uri) } catch { throw new Error(`Invalid post_logout_redirect_uri: ${uri}`) }
    if (isProductionRuntime(env) && url.protocol !== 'https:') throw new Error(`post_logout_redirect_uri must use HTTPS in production: ${uri}`)
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error(`Invalid post_logout_redirect_uri scheme: ${uri}`)
  }
  return list
}

/** The pages' previous rule: doneisbetter.com and its subdomains (plus localhost outside production). */
export function legacyPageRule(url) {
  const h = url.hostname
  return h === 'doneisbetter.com' || h.endsWith('.doneisbetter.com') || (!isProductionRuntime() && (h === 'localhost' || h === '127.0.0.1'))
}
