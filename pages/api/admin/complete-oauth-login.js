/**
 * Complete OAuth Login for SSO Admin
 * 
 * POST /api/admin/complete-oauth-login
 * 
 * WHAT: Exchanges authorization code for tokens and creates public session
 * WHY: SSO Admin needs session cookie for homepage integration
 * HOW: Call token endpoint internally, decode id_token, create session, set cookie
 * 
 * This is a special endpoint for the sso-admin-dashboard OAuth client.
 * Unlike regular OAuth clients that get tokens and manage their own sessions,
 * SSO Admin needs an SSO public session because:
 * 1. Homepage checks session to show/hide SSO Admin button
 * 2. Admin API endpoints expect public session authentication
 */

import { getDb } from '../../../lib/db.mjs'
import { validateAndConsumeCode } from '../../../lib/oauth/codes.mjs'
import { isCodeVerifier } from '../../../lib/oauth/pkce.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../lib/publicSessions.mjs'
import { isAccountDisabledError, accountDisabledBody } from '../../../lib/userStatus.mjs'
import logger from '../../../lib/logger.mjs'
import { runCors } from '../../../lib/cors.mjs'

export default async function handler(req, res) {
  // Apply CORS
  if (runCors(req, res)) return

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  logger.info('Complete OAuth login request', {
    event: 'admin_oauth_complete_start',
    hasCode: !!req.body.code,
  })

  const { code, redirect_uri, code_verifier } = req.body

  if (!code) {
    return res.status(400).json({ error: 'Authorization code is required' })
  }

  if (!redirect_uri) {
    return res.status(400).json({ error: 'redirect_uri is required' })
  }

  try {
    // WHAT: Validate and consume authorization code
    // WHY: Ensure code is valid, unused, and meant for admin dashboard
    // HOW: Use same validation as token endpoint. The callback page sends the
    //      redirect_uri it authorized with (standard token-exchange semantics);
    //      validateAndConsumeCode rejects any value that doesn't exactly match
    //      the one bound to the code, so guessing it from NODE_ENV — which broke
    //      on preview deployments and non-default dev ports — is unnecessary.
    const codeData = isCodeVerifier(code_verifier) && await validateAndConsumeCode({
      code,
      client_id: 'sso-admin-dashboard',
      redirect_uri,
      code_verifier,
      requirePkce: true,
    })

    if (!codeData) {
      logger.warn('Complete OAuth login: invalid or expired code', {
        event: 'admin_oauth_invalid_code',
      })
      return res.status(400).json({ error: 'Invalid or expired authorization code' })
    }

    const { user_id, scope, auth_time } = codeData

    // WHAT: Get user details from database
    // WHY: Need email for session creation and logging
    const db = await getDb()
    const user = await db.collection('publicUsers').findOne({ id: user_id })

    if (!user) {
      logger.error('Complete OAuth login: user not found', {
        event: 'admin_oauth_user_not_found',
        userId: user_id,
      })
      return res.status(500).json({ error: 'User not found' })
    }

    // WHAT: Verify user has admin permissions
    // WHY: Extra security check - user should only reach here if authorized
    const permission = await db.collection('appPermissions').findOne({
      userId: user_id,
      clientId: 'sso-admin-dashboard',
      hasAccess: true,
      status: 'approved',
    })

    if (!permission) {
      logger.warn('Complete OAuth login: no admin permission found', {
        event: 'admin_oauth_no_permission',
        userId: user_id,
      })
      return res.status(403).json({ error: 'Admin access not granted' })
    }

    // WHAT: Create public session (same as email+password login does)
    // WHY: Homepage and admin APIs expect public session cookie
    // HOW: Use the same createPublicSession function as regular login
    const sessionToken = await createPublicSession(user_id, {
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
      // WHAT: The time of the real sign-in, carried by the code; unknown counts as long ago.
      // WHY: Exchanging a code is not a sign-in. Sensitive admin actions ask for a recent one.
      authenticatedAt: auth_time || new Date(0).toISOString(),
    })
    setPublicSessionCookie(res, sessionToken)

    logger.info('Admin OAuth login completed', {
      event: 'admin_oauth_login_success',
      userId: user_id,
      role: permission.role,
      scope,
    })

    return res.status(200).json({
      success: true,
      message: 'Login successful',
    })

  } catch (error) {
    if (isAccountDisabledError(error)) {
      return res.status(403).json(accountDisabledBody())
    }
    logger.error('Complete OAuth login error', {
      event: 'admin_oauth_login_error',
      error: error.message,
      stack: error.stack,
    })

    return res.status(500).json({
      error: 'An unexpected error occurred',
    })
  }
}
