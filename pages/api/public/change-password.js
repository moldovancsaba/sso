/**
 * pages/api/public/change-password.js - Change user password
 * WHAT: Allows authenticated users to change their password
 * WHY: Users need ability to update their credentials for security
 */

import { getPublicSessionFromRequest, revokeAllUserSessions } from '../../../lib/publicSessions.mjs'
import { getDb } from '../../../lib/db.mjs'
import logger from '../../../lib/logger.mjs'
import { validateRequestOrigin } from '../../../lib/middleware/csrf.mjs'
import { revokeUserRefreshTokens } from '../../../lib/oauth/tokens.mjs'
import { invalidateByUser } from '../../../lib/passwordReset.mjs'
import bcrypt from 'bcryptjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const originCheck = validateRequestOrigin(req)
  if (!originCheck.valid) {
    return res.status(403).json({ error: 'Request origin not allowed' })
  }

  try {
    // Get logged-in user
    const current = await getPublicSessionFromRequest(req, res)
    
    if (!current) {
      return res.status(401).json({ error: 'Authentication required' })
    }
    const { user, token } = current

    const { currentPassword, newPassword } = req.body

    // Validate input
    if (!currentPassword || typeof currentPassword !== 'string') {
      return res.status(400).json({ error: 'Current password is required' })
    }

    if (!newPassword || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'New password is required' })
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' })
    }

    const db = await getDb()
    
    // Fetch full user record with password hash
    const fullUser = await db.collection('publicUsers').findOne({ 
      email: user.email 
    })

    if (!fullUser) {
      return res.status(404).json({ error: 'User not found' })
    }

    // An account made with Google or Facebook has no password to compare with.
    if (!fullUser.passwordHash) {
      return res.status(409).json({
        error: 'password_not_set',
        message: 'This account has no password yet. Choose Set a password to get a link by e-mail.',
      })
    }

    // Verify current password
    const isValidPassword = await bcrypt.compare(currentPassword, fullUser.passwordHash)

    if (!isValidPassword) {
      logger.warn('Password change failed - invalid current password', {
        event: 'change_password_invalid',
        userId: user.id,
      })
      return res.status(401).json({ error: 'Current password is incorrect' })
    }

    // Hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, 10)

    // Update password
    await db.collection('publicUsers').updateOne(
      { _id: fullUser._id },
      {
        $set: {
          passwordHash: newPasswordHash,
          updatedAt: new Date().toISOString()
        }
      }
    )

    // WHAT: Sign out every other device and app, and end unused password links.
    // WHY: Whoever knew the old password must not stay signed in.
    await invalidateByUser(user.id)
    await revokeAllUserSessions(user.id, 'password_changed', { exceptToken: token })
    await revokeUserRefreshTokens(user.id, null, 'password_changed')

    logger.info('Password changed successfully', {
      event: 'password_changed',
      userId: user.id,
    })

    return res.status(200).json({
      success: true,
      message: 'Password changed. Other devices were signed out.'
    })

  } catch (error) {
    logger.error('Change password error', {
      event: 'change_password_error',
      error: error.message,
      stack: error.stack
    })

    return res.status(500).json({
      error: 'An unexpected error occurred'
    })
  }
}
