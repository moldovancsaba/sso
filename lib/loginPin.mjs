/**
 * lib/loginPin.mjs - Random PIN verification for login security
 * WHAT: Generates and validates PINs sent to users randomly between 5th-10th login
 * WHY: Additional security layer without constant friction
 */

import { getDb } from './db.mjs'
import crypto from 'crypto'
import logger from './logger.mjs'
import { timingSafeStringEqual } from './timingSafeCompare.mjs'
import { sendEmail } from './email.mjs'
import { buildLoginPinEmail } from './emailTemplates.mjs'

const SETTINGS_COLLECTION = 'systemSettings'

const COLLECTION = 'loginPins'
const PIN_TTL_SECONDS = 300 // 5 minutes
const MIN_LOGIN_TRIGGER = 5
const MAX_LOGIN_TRIGGER = 10
const MAX_ATTEMPTS = 3
const MAX_PINS_PER_WINDOW = 5
const PIN_WINDOW_MS = 15 * 60 * 1000
// A pending PIN with less time left than this is replaced instead of asked for again.
const MIN_TIME_LEFT_MS = 60 * 1000

/**
 * hashPin
 * WHAT: Keyed hash of a PIN, bound to its own random salt.
 * WHY: The database holds no PIN that can be read or worked out without the server key.
 */
function hashPin(pin, salt) {
  const key = (process.env.SSO_ADMIN_MAGIC_SECRET ?? process.env.ADMIN_MAGIC_SECRET)
    || (process.env.SSO_SESSION_SECRET ?? process.env.SESSION_SECRET)
    || ''
  return crypto.createHmac('sha256', key).update(`login_pin.${salt}.${pin}`).digest('hex')
}

// The PIN a user still has to enter: not used, not replaced by a newer one.
const pendingFilter = (userId, userType) => ({
  userId, userType, verified: false, replacedAt: null, pinHash: { $exists: true },
})

/**
 * findPendingPin
 * WHAT: The PIN this user still has to enter, or null. `usable` is false when it has expired
 *       or has no attempts left, so a new one must be sent.
 */
export async function findPendingPin({ userId, userType }) {
  const db = await getDb()
  const doc = await db.collection(COLLECTION).findOne(pendingFilter(userId, userType), { sort: { createdAt: -1 } })
  if (!doc) return null
  return {
    usable: doc.attempts < MAX_ATTEMPTS && new Date(doc.expiresAt).getTime() - Date.now() > MIN_TIME_LEFT_MS,
  }
}

/**
 * clearPendingPins
 * WHAT: Ends every unused PIN of a user.
 * WHY: A new PIN replaces the old one; a PIN that could not be e-mailed must not be asked for.
 */
export async function clearPendingPins({ userId, userType }) {
  const db = await getDb()
  await db.collection(COLLECTION).updateMany(
    pendingFilter(userId, userType),
    { $set: { replacedAt: new Date().toISOString() } }
  )
}

/**
 * generatePin
 * WHAT: Generates a random 6-digit PIN
 * WHY: Easy to type, memorable, secure enough for short TTL
 */
function generatePin() {
  return crypto.randomInt(100000, 1000000).toString()
}

/**
 * shouldTriggerPin
 * WHAT: Determines if PIN should be requested based on login count and system settings
 * WHY: Random between 5-10 logins to be unpredictable but not annoying
 * HOW: Checks both database settings and environment variable. A PIN that was asked for and not
 *      entered yet stays required, unless PIN verification is switched off.
 */
export async function shouldTriggerPin(loginCount, { pending = false } = {}) {
  // WHAT: Check environment variable first (highest priority)
  // WHY: Allow hard-disabling PIN for development/testing
  if ((process.env.SSO_DISABLE_LOGIN_PIN ?? process.env.DISABLE_LOGIN_PIN) === 'true') {
    return false
  }
  
  // WHAT: Check database settings for PIN verification toggle
  // WHY: Allow admins to enable or disable PIN verification without redeploying
  try {
    const db = await getDb()
    const settings = await db.collection(SETTINGS_COLLECTION).findOne({ _id: 'system' })
    
    if (settings && settings.pin_verification_enabled === false) {
      return false
    }
  } catch (error) {
    // WHAT: If database check fails, log and continue with default behavior
    // WHY: Don't block login if database is temporarily unavailable
    logger.warn('Failed to check PIN verification setting', { error: error.message })
  }
  
  if (pending) return true
  if (loginCount < MIN_LOGIN_TRIGGER) return false
  if (loginCount >= MAX_LOGIN_TRIGGER) {
    // Reset trigger on 10th login
    return loginCount % MAX_LOGIN_TRIGGER === 0
  }
  // Random chance between 5-9 logins
  return Math.random() < 0.3 // 30% chance per login
}

/**
 * issuePin
 * WHAT: Creates a PIN for a user and stores it with TTL
 * WHY: User must verify via email to complete login
 */
export async function issuePin({ userId, email, userType = 'admin' }) {
  const db = await getDb()
  const pin = generatePin()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + PIN_TTL_SECONDS * 1000)

  const salt = crypto.randomBytes(16).toString('hex')

  await clearPendingPins({ userId, userType })
  await db.collection(COLLECTION).insertOne({
    pinHash: hashPin(pin, salt),
    salt,
    userId,
    email: email.toLowerCase(),
    userType,
    verified: false,
    replacedAt: null,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    attempts: 0,
  })

  logger.info('Login PIN issued', {
    event: 'login_pin_issued',
    userId,
    userType,
    expiresAt: expiresAt.toISOString(),
  })

  return { pin, expiresAt }
}

/**
 * sendLoginPin
 * WHAT: Issues a new PIN and e-mails it. At most 5 per user in 15 minutes.
 * WHY: One place for the sign-in and for "send a new code". When the mail service fails, no PIN
 *      stays behind that nobody can know.
 * @returns {Promise<{sent: true} | {sent: false, status: number, body: object}>}
 */
export async function sendLoginPin({ userId, email, userType }) {
  const db = await getDb()
  const recent = await db.collection(COLLECTION)
    .find({ userId, userType, createdAt: { $gt: new Date(Date.now() - PIN_WINDOW_MS).toISOString() } })
    .sort({ createdAt: 1 })
    .toArray()
  if (recent.length >= MAX_PINS_PER_WINDOW) {
    const retryAfter = Math.max(1, Math.ceil((new Date(recent[0].createdAt).getTime() + PIN_WINDOW_MS - Date.now()) / 1000))
    const minutes = Math.ceil(retryAfter / 60)
    return {
      sent: false,
      status: 429,
      body: {
        error: 'too_many_pins',
        message: `We sent several codes already. Please try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
        retryAfter,
      },
    }
  }

  await ensurePinIndexes()
  const { pin } = await issuePin({ userId, email, userType })
  const { subject, text } = buildLoginPinEmail({ userType, email, pin })
  try {
    await sendEmail({ to: email, subject, text, category: 'login_pin' })
  } catch (error) {
    await clearPendingPins({ userId, userType })
    logger.error('Failed to send PIN email', { event: 'pin_email_failed', userId, error: error.message })
    return {
      sent: false,
      status: 503,
      body: {
        error: 'email_failed',
        message: 'We could not send the e-mail with your code. Please try again in a few minutes, or sign in another way.',
      },
    }
  }
  return { sent: true }
}

/**
 * verifyPin
 * WHAT: Validates user-submitted PIN
 * WHY: Confirms email ownership and identity
 * HOW: The attempt is counted before the PIN is compared, and the PIN is used up in one step,
 *      so parallel requests get neither extra attempts nor a second session.
 */
export const PIN_EXPIRED = Object.freeze({
  error: 'PIN expired or not found', message: 'The code has expired. Send a new code.', attemptsLeft: 0,
})

export async function verifyPin({ userId, pin, userType = 'admin' }) {
  const db = await getDb()
  const collection = db.collection(COLLECTION)
  const now = new Date().toISOString()
  const fail = (event, error, message, attemptsLeft) => {
    logger.warn('PIN verification failed', { event, userId, userType })
    return { valid: false, error, message, attemptsLeft }
  }
  const expired = () => fail('login_pin_invalid', PIN_EXPIRED.error, PIN_EXPIRED.message, PIN_EXPIRED.attemptsLeft)
  const tooMany = () => fail('login_pin_too_many_attempts', 'Too many attempts', 'Too many attempts. Send a new code.', 0)

  const pinDoc = await collection.findOne(
    { ...pendingFilter(userId, userType), expiresAt: { $gt: now } },
    { sort: { createdAt: -1 } }
  )
  if (!pinDoc) return expired()

  const counted = await collection.findOneAndUpdate(
    { _id: pinDoc._id, verified: false, attempts: { $lt: MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' }
  )
  if (!counted) return tooMany()

  if (!timingSafeStringEqual(pinDoc.pinHash, hashPin(pin, pinDoc.salt))) {
    const attemptsLeft = MAX_ATTEMPTS - counted.attempts
    if (attemptsLeft === 0) return { ...tooMany(), error: 'Incorrect PIN' }
    return fail(
      'login_pin_incorrect',
      'Incorrect PIN',
      `Wrong code. ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`,
      attemptsLeft
    )
  }

  const used = await collection.findOneAndUpdate(
    { _id: pinDoc._id, verified: false, replacedAt: null },
    { $set: { verified: true, verifiedAt: now } }
  )
  if (!used) return expired()

  logger.info('PIN verified successfully', { event: 'login_pin_verified', userId, userType })
  return { valid: true }
}

/**
 * cleanupExpiredPins
 * WHAT: Removes expired PIN documents
 * WHY: Keep collection clean, TTL index does this automatically
 */
export async function ensurePinIndexes() {
  const db = await getDb()
  const collection = db.collection(COLLECTION)

  // Create TTL index on expiresAt
  await collection.createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0, name: 'pin_ttl' }
  )

  // Create index for lookups
  await collection.createIndex(
    { userId: 1, userType: 1, verified: 1 },
    { name: 'pin_lookup' }
  )

  logger.info('Login PIN indexes ensured')
}
