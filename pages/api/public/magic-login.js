/**
 * pages/api/public/magic-login.js - Use an e-mailed link of a user
 * WHAT: POST { token } uses the link up and signs the person in. GET only leads to the page
 *       /magic-link, so opening the link uses nothing up.
 * WHY: Mail programs open links by themselves. The button on the page is pressed by a person.
 *
 * The same route serves the sign-in link, the link that confirms an e-mail address and the link
 * that connects Google or Facebook: each of them proves that the inbox belongs to the person.
 */

import { ensurePublicUserId } from '../../../lib/publicUsers.mjs'
import { findUserByEmail } from '../../../lib/accountLinking.mjs'
import { confirmEmailOwner } from '../../../lib/emailOwnership.mjs'
import { connectProvider } from '../../../lib/socialSignIn.mjs'
import { createPublicSession, setPublicSessionCookie, getSessionRequestMetadata } from '../../../lib/publicSessions.mjs'
import { isUserDisabled, isAccountDisabledError, accountDisabledBody } from '../../../lib/userStatus.mjs'
import { resolveSafeRedirect } from '../../../lib/redirects.mjs'
import { consumePublicMagicToken } from '../../../lib/magic.mjs'
import { linkProblem, redirectToLinkPage } from '../../../lib/magicLinkStatus.mjs'
import { validateRequestOrigin } from '../../../lib/middleware/csrf.mjs'
import { linkRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import logger from '../../../lib/logger.mjs'

export default async function handler(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD') return redirectToLinkPage(res, 'public', req.query)
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  await applyRateLimiter(linkRateLimiter, req, res)
  if (res.writableEnded) return
  if (!validateRequestOrigin(req).valid) return res.status(403).json({ error: 'Request origin not allowed' })

  const refuse = (reason) => {
    logger.warn('E-mailed link not accepted', { event: 'public_magic_login_refused', reason })
    const problem = linkProblem(reason)
    return res.status(problem.status).json(problem.body)
  }

  try {
    const { token, redirect } = req.body ?? {}
    const link = await consumePublicMagicToken(token)
    if (!link.ok) return refuse(link.error)
    const { typ, email, redirectUri } = link.payload

    const found = await findUserByEmail(email)
    if (!found) return refuse('user_not_found')
    if (isUserDisabled(found)) return res.status(403).json(accountDisabledBody())
    const user = await ensurePublicUserId(found)

    if (typ === 'social_link') {
      if (!(await connectProvider(user, link.data))) return refuse('provider_not_connected')
    } else if (user.emailVerified !== true) {
      // The registration e-mail confirms the password too. An ordinary sign-in link does not: on an
      // account that was never confirmed, the password may be somebody else's.
      await confirmEmailOwner(user, { keepPassword: typ === 'email_verification' || user.emailVerified !== false })
    }

    setPublicSessionCookie(res, await createPublicSession(user.id, getSessionRequestMetadata(req)))

    const target = await resolveSafeRedirect(
      [redirect, redirectUri],
      typ === 'public-magic' ? '/' : '/account', { surface: 'magic_login' })
    logger.info('Signed in with an e-mailed link', { event: 'public_magic_login_success', userId: user.id, typ })
    return res.status(200).json({ ok: true, redirect: target })
  } catch (error) {
    if (isAccountDisabledError(error)) return res.status(403).json(accountDisabledBody())
    logger.error('Public magic login error', { event: 'public_magic_login_error', error: error.message })
    return res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please ask for a new link.' })
  }
}
