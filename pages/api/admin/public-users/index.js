/**
 * Admin API - List Public Users
 * 
 * WHAT: Returns list of all public SSO users with filtering and sorting
 * WHY: Admins need to view and manage registered users
 */

import { requireUnifiedAdmin } from '../../../../lib/auth.mjs'
import { getDb } from '../../../../lib/db.mjs'
import { getUserLoginMethods } from '../../../../lib/accountLinking.mjs'
import logger from '../../../../lib/logger.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  try {
    // Verify admin authentication
    const admin = await requireUnifiedAdmin(req, res)
    if (!admin) return // requireUnifiedAdmin already sent error response

    const { filter = 'all', sortBy = 'createdAt', sortOrder = 'desc' } = req.query

    const db = await getDb()

    // Build query
    const query = {}
    if (filter === 'active') {
      // Older accounts have no stored status and count as active (lib/userStatus.mjs).
      query.status = { $ne: 'disabled' }
    } else if (filter === 'disabled') {
      query.status = 'disabled'
    }

    // WHAT: Build sort, restricting the field to a known-sortable allowlist
    // WHY: sortBy came straight from req.query into a dynamic Mongo sort key — an arbitrary
    //      field name isn't itself a classic injection, but there's no reason to accept one
    //      the UI never sends.
    const SORTABLE_FIELDS = ['createdAt', 'updatedAt', 'lastLoginAt', 'email', 'name', 'loginCount', 'status']
    const sortField = SORTABLE_FIELDS.includes(sortBy) ? sortBy : 'createdAt'
    const sort = {}
    sort[sortField] = sortOrder === 'asc' ? 1 : -1

    // WHAT: The password hash is read here only to name the login methods; the answer below lists
    //       its fields one by one and never carries the hash.
    const users = await db.collection('publicUsers')
      .find(query)
      .sort(sort)
      .toArray()

    logger.info('Admin listed public users', {
      event: 'admin_list_public_users',
      adminId: admin.id,
      count: users.length,
      filter,
      sortBy
    })

    return res.status(200).json({
      users: users.map(user => {
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          status: user.status || 'active',
          emailVerified: user.emailVerified !== false,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
          lastLoginAt: user.lastLoginAt,
          loginCount: user.loginCount || 0,
          // The same names the link and unlink endpoints use: password, facebook, google.
          loginMethods: getUserLoginMethods(user),
          hasFacebook: !!user.socialProviders?.facebook, // NEW: Quick Facebook check
        }
      })
    })

  } catch (error) {
    logger.error('Admin list public users error', {
      event: 'admin_list_public_users_error',
      error: error.message,
      stack: error.stack
    })

    return res.status(500).json({
      error: 'An unexpected error occurred'
    })
  }
}
