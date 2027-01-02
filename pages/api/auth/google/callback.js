/**
 * Google OAuth Callback Endpoint
 * 
 * GET /api/auth/google/callback - Handle Google OAuth redirect
 * 
 * WHAT: Receives authorization code from Google, creates user session
 * WHY: Complete Google Sign-In OAuth flow
 * HOW: Exchange code → fetch profile → link/create user → create session → redirect
 * 
 * Query Parameters:
 * - code: Authorization code from Google
 * - state: CSRF protection token (must match session state)
 * - error: OAuth error code (if user denied)
 * - error_description: Human-readable error message
 */

import { exchangeCodeForToken, getGoogleUserProfile, linkOrCreateUser } from '../../../../lib/google.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../../lib/publicSessions.mjs'
import { isAccountDisabledError, accountDisabledLoginPath } from '../../../../lib/userStatus.mjs'
import { findUserByEmail } from '../../../../lib/users.mjs'
import { createSession } from '../../../../lib/sessions.mjs'
import { setAdminSessionCookie } from '../../../../lib/auth.mjs'
import logger from '../../../../lib/logger.mjs'
import { clearCsrfCookie, validateStateCsrfToken } from '../../../../lib/middleware/csrf.mjs'
import { authorizeUrlFrom, withContinuation } from '../../../../lib/oauthContinuation.mjs'
import { loginErrorPath } from '../../../../lib/loginErrors.mjs'
import { parseOAuthCallbackState } from '../../../../lib/oauth/callbackState.mjs'
import { getSocialCallbackRedirectUri } from '../../../../lib/oauth/socialRedirectUri.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { code, state, error, error_description } = req.query
  let oauthRequest = null

  try {
    // WHAT: Decode state parameter to extract CSRF token and OAuth request and admin login flag
    // WHY: Read first, so a person who stops here keeps the app they came from
    let stateData = null
    try {
      if (state) stateData = parseOAuthCallbackState(state)
    } catch (err) {
      logger.error('Failed to decode Google state', { error: err.message })
    }
    oauthRequest = stateData?.oauth_request || null
    const isAdminLogin = stateData?.admin_login === true

    // WHAT: Google answered with an error (mostly: the person pressed Cancel)
    if (error) {
      logger.warn('Google OAuth error', { error, error_description })
      return res.redirect(loginErrorPath(error === 'access_denied' ? 'google_cancelled' : 'google_failed', oauthRequest))
    }

    if (!code || !stateData) {
      return res.redirect(loginErrorPath('google_invalid_state', oauthRequest))
    }

    const csrfValidation = validateStateCsrfToken(req, stateData.csrf)
    if (!csrfValidation.valid) {
      logger.warn('Google callback state validation failed', {
        reason: csrfValidation.reason,
        hasOAuthRequest: !!oauthRequest,
        isAdminLogin,
      })

      if (isAdminLogin) return res.redirect('/admin?error=google_invalid_state')
      return res.redirect(loginErrorPath('google_invalid_state', oauthRequest))
    }

    clearCsrfCookie(res)

    // WHAT: Determine redirect URI based on environment
    // WHY: Must match the redirect URI used in the authorization request
    const redirectUri = getSocialCallbackRedirectUri(
      req,
      (process.env.SSO_GOOGLE_REDIRECT_URI ?? process.env.GOOGLE_REDIRECT_URI),
      '/api/auth/google/callback'
    )

    // WHAT: Exchange authorization code for access token
    // WHY: Need access token to fetch user profile from Google
    const tokenData = await exchangeCodeForToken(code, redirectUri)
    
    if (!tokenData.access_token) {
      throw new Error('Failed to obtain access token from Google')
    }

    // WHAT: Fetch user profile from Google API
    // WHY: Need email and name to create/link user account
    const googleProfile = await getGoogleUserProfile(tokenData.access_token)

    if (!googleProfile.email) {
      logger.error('Google profile missing email', { googleId: googleProfile.id })
      return res.redirect(loginErrorPath('google_no_email', oauthRequest))
    }

    // WHAT: Check if this is an admin login attempt
    // WHY: Allow admin users to login with Google OAuth
    if (isAdminLogin) {
      // Check if the Google email matches an admin user
      const adminUser = googleProfile.verified_email === true ? await findUserByEmail(googleProfile.email) : null
      
      if (!adminUser) {
        logger.warn('Admin login attempt with non-admin Google account', {
          email: googleProfile.email,
          googleId: googleProfile.id,
        })
        return res.redirect('/admin?error=not_admin')
      }
      
      // WHAT: Create admin session in MongoDB
      // WHY: Track admin sessions with server-side management
      const metadata = {
        ip: req.headers['x-forwarded-for'] || req.connection?.remoteAddress || 'unknown',
        userAgent: req.headers['user-agent'] || 'unknown',
        loginMethod: 'google',
      }
      
      const sessionData = await createSession(
        adminUser.id,
        adminUser.email,
        adminUser.role,
        4 * 60 * 60, // 4 hours
        metadata
      )
      
      // WHAT: Set admin session cookie
      const tokenData = {
        token: sessionData.token,
        expiresAt: sessionData.expiresAt,
        userId: adminUser.id,
        role: adminUser.role,
      }
      const signedToken = Buffer.from(JSON.stringify(tokenData)).toString('base64')
      setAdminSessionCookie(res, signedToken, 4 * 60 * 60)
      
      logger.info('Admin Google login successful', {
        userId: adminUser.id,
        email: adminUser.email,
        role: adminUser.role,
        googleId: googleProfile.id,
      })
      
      // Redirect to admin dashboard
      return res.redirect(302, '/admin/dashboard')
    }
    
    // Regular public user login
    // WHAT: Link Google account to existing user or create new user
    // WHY: Maintain single user identity across login methods
    const { user, isNewUser, confirmByEmail } = await linkOrCreateUser(googleProfile, {
      redirectUri: authorizeUrlFrom(oauthRequest),
    })
    if (confirmByEmail) {
      return res.redirect(302, withContinuation('/link-account/check-inbox?provider=google', { oauthRequest }))
    }

    // WHAT: Create public user session in MongoDB
    // WHY: Track logged-in users with server-side session management
    const metadata = {
      ip: req.headers['x-forwarded-for'] || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
      loginMethod: 'google',
    }

    const sessionToken = await createPublicSession(user.id, metadata)

    // WHAT: Set session cookie with Domain attribute for subdomain sharing
    // WHY: Enable SSO across *.doneisbetter.com
    setPublicSessionCookie(res, sessionToken)

    logger.info('Google login successful', {
      userId: user.id,
      email: user.email,
      isNewUser,
      googleId: googleProfile.id,
      hasOAuthRequest: !!oauthRequest,
    })

    // WHAT: Determine where to redirect user after login
    // WHY: Return user to the app they were trying to access or continue OAuth flow
    
    // Priority:
    // 1. OAuth flow - redirect to authorization endpoint with preserved request
    // 2. Regular login - redirect to home page
    
    const authorizeUrl = authorizeUrlFrom(oauthRequest)
    if (authorizeUrl) return res.redirect(302, authorizeUrl)

    // Regular login - go to home page
    const redirectUrl = '/?login=success'

    return res.redirect(302, redirectUrl)

  } catch (error) {
    // WHAT: A disabled account is sent to the login page with the plain message.
    if (isAccountDisabledError(error)) return res.redirect(302, accountDisabledLoginPath(oauthRequest))

    logger.error('Google callback error', {
      error: error.message,
      stack: error.stack,
    })

    return res.redirect(loginErrorPath('google_failed', oauthRequest))
  }
}
