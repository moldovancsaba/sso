/**
 * pages/api/admin/magic-login.js - Use an e-mailed sign-in link of an admin
 * WHAT: POST { token } uses the link up and opens an admin session. GET only leads to the page
 *       /magic-link, so opening the link uses nothing up.
 */

import { consumeMagicToken } from '../../../lib/magic.mjs'
import { linkProblem, redirectToLinkPage } from '../../../lib/magicLinkStatus.mjs'
import { findUserByEmail, ensureUserUuid } from '../../../lib/users.mjs'
import { createSession } from '../../../lib/sessions.mjs'
import { setAdminSessionCookie } from '../../../lib/auth.mjs'
import { resolveSafeRedirect } from '../../../lib/redirects.mjs'
import { validateRequestOrigin } from '../../../lib/middleware/csrf.mjs'
import { strictRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import logger from '../../../lib/logger.mjs'

const SESSION_SECONDS = 7 * 24 * 60 * 60

/** @param {(email: string) => boolean} [mayUse] - a further rule for who may use the link */
export async function openAdminLink(req, res, { kind, mayUse = () => true }) {
  if (req.method === 'GET' || req.method === 'HEAD') return redirectToLinkPage(res, kind, req.query)
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(strictRateLimiter, req, res)
  if (res.writableEnded) return
  if (!validateRequestOrigin(req).valid) return res.status(403).json({ error: 'Request origin not allowed' })

  const refuse = (reason) => {
    logger.warn('Admin link not accepted', { event: 'magic_login_refused', reason })
    const problem = linkProblem(reason)
    return res.status(problem.status).json(problem.body)
  }

  try {
    const { token, redirect } = req.body ?? {}
    const link = await consumeMagicToken(token)
    if (!link.ok) return refuse(link.error)
    if (!mayUse(link.payload.email)) return refuse('not_allowed')
    const found = await findUserByEmail(link.payload.email)
    if (!found) return refuse('user_not_found')
    const user = await ensureUserUuid(found)

    const session = await createSession(user.id, user.email, user.role, SESSION_SECONDS)
    const envelope = { token: session.token, expiresAt: session.expiresAt, userId: user.id, role: user.role }
    setAdminSessionCookie(res, Buffer.from(JSON.stringify(envelope)).toString('base64'), SESSION_SECONDS)

    const target = await resolveSafeRedirect([redirect, link.payload.redirectUri], '/admin', { surface: 'admin_magic_login' })
    logger.info('Admin signed in with an e-mailed link', { event: 'magic_login_success', userId: user.id })
    return res.status(200).json({ ok: true, redirect: target })
  } catch (error) {
    logger.error('Magic login error', { event: 'magic_login_error', error: error.message })
    return res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please ask for a new link.' })
  }
}

export default function handler(req, res) {
  return openAdminLink(req, res, { kind: 'admin' })
}
