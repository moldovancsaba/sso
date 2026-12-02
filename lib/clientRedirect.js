/**
 * lib/clientRedirect.js — browser side of the redirect policy
 *
 * WHAT: Asks POST /api/public/redirect-check where the page may send the user, then navigates.
 *       A refused target lands on the fallback with `?redirect_notice=1`, which the landing
 *       page turns into a short notice. A failed or slow check (3 s) counts as refused.
 * WHY: The login, register and logout pages each had their own hostname-only check that
 *      ignored the scheme (security-embargo issue 2). The server now decides.
 */

export const REDIRECT_NOTICE_TEXT = 'The link you came from is not a registered app, so you were brought to your account page.'
export const LOGOUT_REDIRECT_NOTICE_TEXT = 'The link you came from is not a registered app, so you were brought to the home page.'

function withNotice(path) {
  return `${path}${path.includes('?') ? '&' : '?'}redirect_notice=1`
}

export async function resolveRedirectTarget(target, { surface = 'login', timeoutMs = 3000, fetchImpl } = {}) {
  const fallback = surface === 'logout' ? '/' : '/account'
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null)
  if (typeof target !== 'string' || !target || !doFetch) return { allowed: false, target: fallback }
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const res = await doFetch('/api/public/redirect-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, surface }),
      signal: controller?.signal,
    })
    if (!res.ok) return { allowed: false, target: fallback }
    const data = await res.json()
    if (data?.allowed === true && typeof data.target === 'string') return { allowed: true, target: data.target }
    return { allowed: false, target: fallback }
  } catch {
    return { allowed: false, target: fallback }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// WHAT: Pages decoded the parameter once more before checking it; keep that so links
//       that double-encode their return URL still work. The server re-checks the decoded
//       value and one further decoding for control characters and backslashes.
function decodePageParam(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Navigates to the decided target; a refusal lands on the fallback with the notice flag. */
export async function navigateToCheckedRedirect(target, options = {}) {
  const decision = await resolveRedirectTarget(decodePageParam(String(target)), options)
  window.location.href = decision.allowed ? decision.target : withNotice(decision.target)
}
