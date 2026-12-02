/**
 * POST /api/public/redirect-check
 * WHAT: Lets the login, register and logout pages ask the server where they may send the
 *       user next (lib/redirectPolicy.mjs). The pages never decide this themselves.
 * WHY: The pages used to have their own hostname-only check that never looked at the
 *      scheme, so `javascript://localhost/%0a...` passed and ran on this origin
 *      (security-embargo issue 2).
 *
 * Body: { target: string, surface?: 'login'|'register'|'logout' }
 * 200 { allowed: true,  target }       -> the page navigates to target
 * 200 { allowed: false, target: '/account' | '/' } -> the page goes there and shows a notice
 * 400 { error: 'invalid_request' }     -> target missing, not a string, or over 2,048 chars
 */
import { evaluateRedirect, legacyPageRule, MAX_TARGET_LENGTH } from '../../../lib/redirectPolicy.mjs'
import { apiRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'

const SURFACES = new Set(['login', 'register', 'logout'])

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(apiRateLimiter, req, res)
  if (res.writableEnded) return

  const { target, surface: rawSurface } = req.body ?? {}
  if (typeof target !== 'string' || target.length === 0 || target.length > MAX_TARGET_LENGTH) {
    return res.status(400).json({ error: 'invalid_request' })
  }
  const surface = SURFACES.has(rawSurface) ? rawSurface : 'login'
  const fallback = surface === 'logout' ? '/' : '/account'

  const decision = await evaluateRedirect(target, { fallback, surface, legacyAllowed: legacyPageRule })
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).json({ allowed: decision.allowed, target: decision.target })
}
