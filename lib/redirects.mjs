import logger from './logger.mjs'
import { checkSyntax, evaluateRedirect } from './redirectPolicy.mjs'

function getAllowedOrigins() {
  const configuredOrigins = process.env.SSO_ALLOWED_ORIGINS?.split(',') || []
  const baseOrigins = [
    process.env.SSO_BASE_URL,
    process.env.NEXT_PUBLIC_SSO_BASE_URL,
  ].filter(Boolean)

  return [...new Set([...configuredOrigins, ...baseOrigins])]
    .map((origin) => origin.trim())
    .filter(Boolean)
}

export function isSafeRedirectTarget(target, options = {}) {
  const {
    allowRelative = true,
  } = options

  if (!target || typeof target !== 'string') {
    return false
  }

  const normalizedTarget = target.trim()
  if (!normalizedTarget) {
    return false
  }

  // WHAT: The always-enforced syntax rules of lib/redirectPolicy.mjs come first.
  // WHY: `/\evil.com` started with '/' and passed, and browsers resolve it as //evil.com;
  //      http://localhost was accepted in production.
  if (typeof checkSyntax(normalizedTarget) === 'string') {
    return false
  }

  // WHAT: '/' alone is a safe relative path, but '//host/path' is browser-interpreted as
  //       protocol-relative — i.e. an external redirect to whatever origin follows the slashes.
  // WHY: Without excluding it, isSafeRedirectTarget('//evil.com') would incorrectly return true.
  if (allowRelative && normalizedTarget.startsWith('/') && !normalizedTarget.startsWith('//')) {
    return true
  }

  try {
    const url = new URL(normalizedTarget)

    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return false
    }

    if (process.env.NODE_ENV !== 'production' && (url.hostname === 'localhost' || url.hostname.endsWith('.localhost'))) {
      return true
    }

    const allowedOrigins = getAllowedOrigins()
    return allowedOrigins.some((origin) => {
      try {
        return new URL(origin).origin === url.origin
      } catch {
        return false
      }
    })
  } catch (error) {
    logger.warn('Invalid redirect target format', {
      target: normalizedTarget,
      error: error.message,
    })
    return false
  }
}

/**
 * resolveSafeRedirect
 * WHAT: The first candidate the redirect policy allows, else the fallback.
 * WHY: Thin wrapper over lib/redirectPolicy.mjs so the magic-link routes keep their shape.
 *      The previous rule (isSafeRedirectTarget) is the legacy rule for the log-only week.
 */
export async function resolveSafeRedirect(candidates, fallback = '/', { surface = 'magic_login' } = {}) {
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'string') continue
    const decision = await evaluateRedirect(candidate.trim(), {
      fallback,
      surface,
      legacyAllowed: () => isSafeRedirectTarget(candidate),
    })
    if (decision.allowed) {
      return candidate.trim().startsWith('/') ? candidate.trim() : decision.target
    }
  }

  return fallback
}
