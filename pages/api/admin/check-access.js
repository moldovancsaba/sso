/**
 * Check Admin Access Endpoint
 * 
 * GET /api/admin/check-access
 * 
 * WHAT: Validates if user has admin access via unified permission system
 * WHY: Allow admin login page to check permissions without separate auth
 * HOW: Validate public session → check appPermissions for SSO Admin client
 */

import { readAdminGrant } from '../../../lib/auth.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  try {
    const result = await readAdminGrant(req, res)

    if (!result || result.ended) {
      // WHAT: 401 for everyone without open admin access; the code tells the home page that this
      //       person is an admin who only has to sign in again.
      return res.status(401).json({
        error: result
          ? { code: 'REAUTH_REQUIRED', message: 'Your admin session has ended. Please sign in again.' }
          : { code: 'UNAUTHORIZED', message: 'No admin access. Please login at https://sso.doneisbetter.com' }
      })
    }

    // WHAT: Return user info with admin role
    // WHY: Frontend displays user info and redirects to dashboard
    return res.status(200).json({
      success: true,
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        role: result.adminPermission.role,
      }
    })

  } catch (error) {
    console.error('Admin access check error:', error)
    return res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Failed to check admin access'
      }
    })
  }
}
