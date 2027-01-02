// WHAT: Public user management for SSO service
// WHY: Enable public user registration and authentication (separate from admin users)
// Strategic: Public users are regular users who register/login to use SSO-protected applications

import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { getDb } from './db.mjs'
import logger from './logger.mjs'

const SALT_ROUNDS = 12

/** The one answer to a password sign-in that did not work, whatever the cause. */
export const INVALID_CREDENTIALS = Object.freeze({
  error: 'invalid_credentials',
  message: 'Email or password is incorrect. You can also sign in with Google, Facebook or an e-mail link.',
})

// A hash that no password matches, made when it is first needed.
let noPassword
/**
 * Compares a password with the one of the account. Without an account or a password in it the
 * same work is done, so the answer takes as long.
 * @param {{passwordHash?: string}|null} user
 */
export async function passwordMatches(user, password) {
  const hash = user?.passwordHash || await (noPassword ??= bcrypt.hash(randomUUID(), SALT_ROUNDS))
  return (await bcrypt.compare(password, hash)) && Boolean(user?.passwordHash)
}

/**
 * WHAT: Create a new public user account
 * WHY: Enable public user registration with email/password
 * 
 * @param {Object} userData - { email, password, name }
 * @returns {Promise<Object>} Created user (without password)
 */
export async function createPublicUser({ email, password, name }) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  // WHAT: Normalize email to lowercase for case-insensitive matching
  const normalizedEmail = String(email || '').trim().toLowerCase()
  
  if (!normalizedEmail || !password || !name) {
    throw new Error('Email, password, and name are required')
  }
  
  // WHAT: Check if user already exists
  const existing = await usersCollection.findOne({ email: normalizedEmail })
  if (existing) {
    throw new Error('User with this email already exists')
  }
  
  // WHAT: Hash password with bcrypt (salt rounds: 12)
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS)
  
  const now = new Date().toISOString()
  const user = {
    id: randomUUID(),
    email: normalizedEmail,
    name: String(name).trim(),
    passwordHash,
    role: 'user', // Regular user (not admin)
    status: 'active',
    emailVerified: false, // until the owner uses the link that is sent to the address
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
  }
  
  const result = await usersCollection.insertOne(user)
  
  logger.info('Public user created', {
    userId: user.id,
    email: user.email,
    name: user.name,
  })
  
  // WHAT: Return user without password hash
  const { passwordHash: _, ...userWithoutPassword } = user
  return userWithoutPassword
}

/**
 * WHAT: Validate user credentials and return user if valid
 * WHY: Enable public user login
 * 
 * @param {string} email - User email
 * @param {string} password - User password (plain text)
 * @returns {Promise<Object|null>} User object if valid, null otherwise
 */
export async function validateUserCredentials(email, password) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  const normalizedEmail = String(email || '').trim().toLowerCase()
  
  // WHAT: Find user by email
  const user = await usersCollection.findOne({ email: normalizedEmail })
  if (!user) {
    logger.warn('Login attempt - user not found', { email: normalizedEmail })
    return null
  }
  
  // WHAT: Verify password with bcrypt
  const isValid = await bcrypt.compare(password, user.passwordHash)
  if (!isValid) {
    logger.warn('Login attempt - invalid password', { email: normalizedEmail, userId: user.id })
    return null
  }
  
  // WHAT: Update last login timestamp
  const now = new Date().toISOString()
  await usersCollection.updateOne(
    { _id: user._id },
    { 
      $set: { 
        lastLoginAt: now,
        updatedAt: now,
      } 
    }
  )
  
  logger.info('User login successful', {
    userId: user.id,
    email: user.email,
  })
  
  // WHAT: Return user without password hash
  const { passwordHash: _, ...userWithoutPassword } = user
  return userWithoutPassword
}

/**
 * WHAT: Find public user by ID
 * WHY: Used for session validation
 * 
 * @param {string} userId - User UUID
 * @returns {Promise<Object|null>} User object (without password) or null
 */
export async function findPublicUserById(userId) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  const user = await usersCollection.findOne({ id: userId })
  if (!user) return null
  
  // WHAT: Return user without password hash
  const { passwordHash: _, ...userWithoutPassword } = user
  return userWithoutPassword
}

/**
 * WHAT: Find public user by email
 * WHY: Used for checking if user exists during registration
 * 
 * @param {string} email - User email
 * @returns {Promise<Object|null>} User object (without password) or null
 */
export async function findPublicUserByEmail(email) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  const normalizedEmail = String(email || '').trim().toLowerCase()
  const user = await usersCollection.findOne({ email: normalizedEmail })
  if (!user) return null
  
  // WHAT: Return user without password hash
  const { passwordHash: _, ...userWithoutPassword } = user
  return userWithoutPassword
}

/**
 * WHAT: Ensure a public user has a stable UUID identifier.
 * WHY: Legacy records may still only have MongoDB ObjectId, but sessions and
 *      OAuth flows expect UUID-based user IDs consistently.
 *
 * @param {Object} user - Public user document
 * @returns {Promise<Object>} Same user object with `id` guaranteed
 */
export async function ensurePublicUserId(user) {
  if (!user) {
    throw new Error('User is required')
  }

  if (user.id) {
    return user
  }

  if (!user._id) {
    throw new Error('Cannot assign UUID without user _id')
  }

  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  const uuid = randomUUID()

  await usersCollection.updateOne(
    { _id: user._id },
    { $set: { id: uuid, updatedAt: new Date().toISOString() } }
  )

  logger.info('Added UUID to legacy public user', {
    userId: uuid,
    email: user.email,
  })

  return {
    ...user,
    id: uuid,
  }
}

/**
 * WHAT: Update public user profile
 * WHY: Enable users to update their name or email
 * 
 * @param {string} userId - User UUID
 * @param {Object} updates - { name?, email? }
 * @returns {Promise<Object>} Updated user
 */
/**
 * WHAT: Update public user password
 * WHY: Enable password changes for forgot password and password reset flows
 * 
 * @param {string} userId - User UUID
 * @param {string} newPassword - New password (plain text, will be hashed)
 * @returns {Promise<void>}
 */
export async function updatePublicUserPassword(userId, newPassword) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  if (!newPassword) {
    throw new Error('Password is required')
  }
  
  // WHAT: Hash new password with bcrypt
  const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS)
  
  const result = await usersCollection.updateOne(
    { id: userId },
    {
      $set: {
        passwordHash,
        updatedAt: new Date().toISOString(),
      }
    }
  )
  
  if (result.matchedCount === 0) {
    throw new Error('User not found')
  }
  
  logger.info('Public user password updated', {
    userId,
    timestamp: new Date().toISOString(),
  })
}

export async function updatePublicUser(userId, updates) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  const updateFields = {}
  
  if (updates.name) {
    updateFields.name = String(updates.name).trim()
  }
  
  if (updates.email) {
    const normalizedEmail = String(updates.email).trim().toLowerCase()
    // Check if email is already taken
    const existing = await usersCollection.findOne({ 
      email: normalizedEmail,
      id: { $ne: userId }
    })
    if (existing) {
      throw new Error('Email already in use')
    }
    updateFields.email = normalizedEmail
  }
  
  if (Object.keys(updateFields).length === 0) {
    throw new Error('No updates provided')
  }
  
  updateFields.updatedAt = new Date().toISOString()
  
  const result = await usersCollection.findOneAndUpdate(
    { id: userId },
    // A new address is a new inbox: its owner has to confirm it.
    { $set: updateFields, ...(updateFields.email && { $unset: { emailVerified: '', emailVerifiedAt: '' } }) },
    { returnDocument: 'after' }
  )
  
  if (!result) {
    throw new Error('User not found')
  }
  
  logger.info('Public user updated', {
    userId,
    updates: Object.keys(updateFields),
  })
  
  // WHAT: Return user without password hash
  const { passwordHash: _, ...userWithoutPassword } = result
  return userWithoutPassword
}

/**
 * WHAT: Change user password
 * WHY: Enable users to update their password
 * 
 * @param {string} userId - User UUID
 * @param {string} currentPassword - Current password (for verification)
 * @param {string} newPassword - New password
 * @returns {Promise<boolean>} Success
 */
export async function changeUserPassword(userId, currentPassword, newPassword) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  // WHAT: Verify current password
  const user = await usersCollection.findOne({ id: userId })
  if (!user) {
    throw new Error('User not found')
  }
  
  const isValid = await bcrypt.compare(currentPassword, user.passwordHash)
  if (!isValid) {
    throw new Error('Current password is incorrect')
  }
  
  // WHAT: Hash new password
  const newPasswordHash = await bcrypt.hash(newPassword, SALT_ROUNDS)
  
  await usersCollection.updateOne(
    { id: userId },
    { 
      $set: { 
        passwordHash: newPasswordHash,
        updatedAt: new Date().toISOString(),
      } 
    }
  )
  
  logger.info('User password changed', { userId })
  
  return true
}

/**
 * resetPassword
 * WHAT: Resets public user password without requiring current password.
 * WHY: Used by password reset flow where user proves identity via email token.
 * 
 * @param {Object} params
 * @param {string} params.userId - User's UUID
 * @param {string} params.newPlainPassword - New password in plain text
 * @returns {Promise<boolean>} - Success
 * @throws {Error} - If user not found or password invalid
 */
export async function resetPassword({ userId, newPlainPassword }) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  
  // WHAT: Validate new password
  // WHY: Ensure minimum password strength requirements
  if (!newPlainPassword || typeof newPlainPassword !== 'string' || newPlainPassword.length < 8) {
    throw new Error('Password must be at least 8 characters')
  }
  
  // WHAT: Verify user exists
  // WHY: Fail fast if user ID is invalid
  const user = await usersCollection.findOne({ id: userId })
  if (!user) {
    throw new Error('User not found')
  }
  
  // WHAT: Hash new password with bcrypt (reuse existing SALT_ROUNDS)
  // WHY: Consistent with existing password storage; secure hashing
  const newPasswordHash = await bcrypt.hash(newPlainPassword, SALT_ROUNDS)
  
  // WHAT: Update password and timestamp
  // WHY: Password reset is security-critical; requires audit trail
  await usersCollection.updateOne(
    { id: userId },
    { 
      $set: { 
        passwordHash: newPasswordHash,
        updatedAt: new Date().toISOString(),
      } 
    }
  )
  
  logger.info('Public user password reset', { userId })
  
  return true
}

/**
 * setEmailVerified
 * WHAT: Marks public user's email as verified with timestamp.
 * WHY: Email verification enables password reset and confirms account ownership.
 * 
 * @param {Object} params
 * @param {string} params.userId - User's UUID
 * @param {boolean} [params.value=true] - Verification status (default: true)
 * @param {string} [params.at] - Verification timestamp (default: now)
 * @returns {Promise<Object>} - Updated user document (without password)
 * @throws {Error} - If user not found
 */
export async function setEmailVerified({ userId, value = true, at }) {
  const db = await getDb()
  const usersCollection = db.collection('publicUsers')
  const now = new Date().toISOString()
  const verifiedAt = value ? (at || now) : null
  
  // WHAT: Update email verification status and timestamp
  // WHY: Track when email was verified for security and audit purposes
  const result = await usersCollection.findOneAndUpdate(
    { id: userId },
    { 
      $set: { 
        emailVerified: value,
        emailVerifiedAt: verifiedAt,
        updatedAt: now
      } 
    },
    { returnDocument: 'after' }
  )
  
  if (!result) {
    throw new Error('User not found')
  }
  
  logger.info('Public user email verification status updated', {
    userId,
    emailVerified: value,
    verifiedAt,
  })
  
  // WHAT: Return user without password hash
  // WHY: Security; never expose password hashes
  const { passwordHash: _, ...userWithoutPassword } = result
  return userWithoutPassword
}

/**
 * recordFinishedSignIn
 * WHAT: Counts a sign-in that was completed.
 * WHY: The count decides when a login PIN is asked for, so a sign-in that stopped at the PIN
 *      must not move it on.
 */
export async function recordFinishedSignIn(userId) {
  const db = await getDb()
  await db.collection('publicUsers').updateOne(
    { id: userId },
    { $inc: { loginCount: 1 }, $set: { lastLoginAt: new Date().toISOString() } }
  )
}
