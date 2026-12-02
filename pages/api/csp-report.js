/**
 * POST /api/csp-report
 * WHAT: Receives Content-Security-Policy violation reports and logs the directive and the
 *       blocked origin only (`sso_csp_report`).
 * WHY: The nonce-based CSP runs in Report-Only mode during the redirect-policy log week;
 *      these reports show what would break before it is enforced (security-embargo issue 2).
 */
import { apiRateLimiter } from '../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../lib/apiHelpers.mjs'
import logger from '../../lib/logger.mjs'

export const config = { api: { bodyParser: false } }

const MAX_BYTES = 8 * 1024

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BYTES) {
        resolve(null)
        req.destroy?.()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(null))
  })
}

function originOf(value) {
  if (typeof value !== 'string' || !value) return null
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value.slice(0, 40) // 'inline', 'eval', ...
  try { return new URL(value).origin } catch { return null }
}

export function summarizeReport(parsed) {
  const entries = Array.isArray(parsed) ? parsed.map((r) => r?.body || r) : [parsed?.['csp-report'] || parsed]
  return entries.filter(Boolean).slice(0, 5).map((r) => ({
    directive: String(r['effective-directive'] || r.effectiveDirective || r['violated-directive'] || r.violatedDirective || '').slice(0, 60),
    blocked_origin: originOf(r['blocked-uri'] || r.blockedURL || r.blockedUri),
  }))
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }
  await applyRateLimiter(apiRateLimiter, req, res)
  if (res.writableEnded) return

  const raw = await readBody(req)
  if (raw === null) return res.status(413).end()
  try {
    for (const entry of summarizeReport(JSON.parse(raw))) {
      logger.warn('csp report', { event: 'sso_csp_report', ...entry })
    }
  } catch {
    // A malformed report is not worth an error line.
  }
  return res.status(204).end()
}
