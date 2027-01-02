/**
 * pages/api/public/resend-pin.js - Send a new login PIN
 * WHAT: E-mails a new PIN to a user who has just entered the right password and was asked for one.
 * WHY: Asking for a new code is not a new sign-in. The password is checked again, so nobody else
 *      can have codes sent or replace the user's code.
 */
import { getDb } from '../../../lib/db.mjs'
import { INVALID_CREDENTIALS, passwordMatches } from '../../../lib/publicUsers.mjs'
import logger from '../../../lib/logger.mjs'
import { findPendingPin, sendLoginPin } from '../../../lib/loginPin.mjs'
import { loginRateLimiter, loginAddressRateLimiter } from '../../../lib/middleware/rateLimit.mjs'
import { applyRateLimiter } from '../../../lib/apiHelpers.mjs'
import { isUserDisabled, accountDisabledBody } from '../../../lib/userStatus.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  // The same counters as the sign-in: a wrong password here is a wrong password.
  await applyRateLimiter(loginAddressRateLimiter, req, res)
  if (res.writableEnded) return
  await applyRateLimiter(loginRateLimiter, req, res)
  if (res.writableEnded) return

  try {
    const { email, password } = req.body ?? {}
    if (!email || typeof email !== 'string' || !password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required' })
    }

    const db = await getDb()
    const user = await db.collection('publicUsers').findOne({ email: email.trim().toLowerCase() })
    if (!(await passwordMatches(user, password)) || !user.id) {
      return res.status(401).json(INVALID_CREDENTIALS)
    }
    if (isUserDisabled(user)) return res.status(403).json(accountDisabledBody())

    const pinUser = { userId: user.id, userType: 'public' }
    if (!(await findPendingPin(pinUser))) {
      return res.status(409).json({ error: 'no_pending_pin', message: 'Please sign in again.' })
    }

    const delivery = await sendLoginPin({ ...pinUser, email: user.email })
    if (!delivery.sent) return res.status(delivery.status).json(delivery.body)
    return res.status(200).json({ success: true, message: 'We sent you a new code.' })
  } catch (error) {
    logger.error('Resend PIN error', { event: 'pin_resend_error', error: error.message })
    return res.status(500).json({ error: 'An unexpected error occurred' })
  }
}
