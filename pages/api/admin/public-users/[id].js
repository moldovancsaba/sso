/**
 * Admin API - Manage Individual Public User
 * 
 * WHAT: Update or delete specific public user
 * WHY: Admins need ability to disable/enable/delete user accounts
 */

import { requireUnifiedAdmin } from '../../../../lib/auth.mjs'
import { getDb } from '../../../../lib/db.mjs'
import logger from '../../../../lib/logger.mjs'
import { revokeAllUserSessions } from '../../../../lib/publicSessions.mjs'
import { revokeUserRefreshTokens } from '../../../../lib/oauth/tokens.mjs'
import { purgeOAuthRecords } from '../../../../lib/oauth/userRecords.mjs'
import { logAuditEvent, AuditAction } from '../../../../lib/auditLog.mjs'

export default async function handler(req, res) {
  const { id } = req.query

  if (!id) {
    return res.status(400).json({ error: 'User ID is required' })
  }

  try {
    // Verify admin authentication
    const requiresFreshAuth = req.method === 'PATCH' || req.method === 'DELETE'
    const admin = await requireUnifiedAdmin(req, res, {
      requireFreshAuth: requiresFreshAuth,
    })
    if (!admin) return // requireUnifiedAdmin already sent error response

    const db = await getDb()

    if (req.method === 'PATCH') {
      // Update user (status only for now)
      const { status } = req.body

      if (!status || !['active', 'disabled'].includes(status)) {
        return res.status(400).json({ error: 'Valid status required (active or disabled)' })
      }

      // WHAT: An admin cannot disable their own account.
      // WHY: Disabling ends the admin's own sessions at once; the last admin would lock
      //      everyone out of the console.
      if (status === 'disabled' && admin.id === id) {
        return res.status(400).json({ error: 'cannot_disable_self', message: 'You cannot disable your own account.' })
      }

      const result = await db.collection('publicUsers').findOneAndUpdate(
        { id },
        { 
          $set: { 
            status,
            updatedAt: new Date().toISOString()
          } 
        },
        { returnDocument: 'after' }
      )

      if (!result) {
        return res.status(404).json({ error: 'User not found' })
      }

      logger.info('Admin updated public user status', {
        event: 'admin_update_public_user',
        adminId: admin.id,
        userId: id,
        newStatus: status
      })

      // WHAT: Disabling ends the user's sessions and refresh tokens at once.
      // WHY: The status is written first; a session created in between is refused at
      //      session read anyway. Re-enabling restores nothing: the user signs in again.
      //      Idempotent, so an admin can retry after a partial failure.
      if (status === 'disabled') {
        let revokedSessions
        let revokedRefreshTokens
        try {
          revokedSessions = await revokeAllUserSessions(id, 'account_disabled')
          revokedRefreshTokens = await revokeUserRefreshTokens(id, null, 'account_disabled')
        } catch (revokeError) {
          logger.error('user disable revocation incomplete', {
            event: 'sso_user_disable_revocation_failed',
            adminId: admin.id,
            userId: id,
            errorName: revokeError?.name || 'Error',
          })
          return res.status(500).json({
            error: 'revocation_incomplete',
            message: 'Status saved, but sign-out failed; try again.',
          })
        }

        logger.info('user disabled', {
          event: 'sso_user_disabled',
          adminId: admin.id,
          userId: id,
          revokedSessions,
          revokedRefreshTokens,
        })
        try {
          await logAuditEvent({
            action: AuditAction.USER_DISABLED,
            userId: admin.id,
            userEmail: admin.email,
            userRole: admin.role,
            resource: 'public_user',
            resourceId: id,
            afterState: { status: 'disabled' },
            metadata: { revokedSessions, revokedRefreshTokens },
          })
        } catch (auditError) {
          logger.error('audit write failed', { event: 'sso_audit_write_failed', action: 'user.disabled', errorName: auditError?.name || 'Error' })
        }

        return res.status(200).json({
          success: true,
          message: 'User disabled',
          revokedSessions,
          revokedRefreshTokens,
        })
      }

      return res.status(200).json({
        success: true,
        message: 'User updated successfully'
      })

    } else if (req.method === 'DELETE') {
      // Delete user and all associated data
      const user = await db.collection('publicUsers').findOne({ id })
      
      if (!user) {
        return res.status(404).json({ error: 'User not found' })
      }

      // Delete user record
      await db.collection('publicUsers').deleteOne({ id })

      // Delete all sessions
      await db.collection('publicSessions').deleteMany({ userId: id })

      // Delete authorization codes, refresh tokens and consents
      await purgeOAuthRecords(db, id)

      // Delete access to apps, the admin console included
      await db.collection('appPermissions').deleteMany({ userId: id })

      // Delete links to set a new password
      await db.collection('passwordResetTokens').deleteMany({ userId: id })

      // Delete any login PINs
      await db.collection('loginPins').deleteMany({ userId: id })

      // Delete any magic link tokens
      await db.collection('publicMagicTokens').deleteMany({ email: user.email })

      logger.info('Admin deleted public user', {
        event: 'admin_delete_public_user',
        adminId: admin.id,
        userId: id
      })

      return res.status(200).json({
        success: true,
        message: 'User deleted successfully'
      })

    } else {
      res.setHeader('Allow', 'PATCH, DELETE')
      return res.status(405).json({ error: 'Method not allowed' })
    }

  } catch (error) {
    logger.error('Admin manage public user error', {
      event: 'admin_manage_public_user_error',
      error: error.message,
      stack: error.stack
    })

    return res.status(500).json({
      error: 'An unexpected error occurred'
    })
  }
}
