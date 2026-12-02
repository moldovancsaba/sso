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
import { parseOAuthCallbackState } from '../../../../lib/oauth/callbackState.mjs'
import { getSocialCallbackRedirectUri } from '../../../../lib/oauth/socialRedirectUri.mjs'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { code, state, error, error_description } = req.query

  try {
    // WHAT: Handle OAuth errors (user denied permission)
    // WHY: Provide clear error message to user
    if (error) {
      logger.warn('Google OAuth error', { error, error_description })
      return res.redirect(`/?error=google_${error}&message=${encodeURIComponent(error_description || 'Google login failed')}`)
    }

    // WHAT: Validate required parameters
    if (!code) {
      return res.status(400).json({ error: 'Authorization code is required' })
    }

    if (!state) {
      return res.status(400).json({ error: 'State parameter is required' })
    }

    // WHAT: Decode state parameter to extract CSRF token, OAuth request, and admin login flag
    // WHY: State contains CSRF protection, OAuth flow context, and admin login indicator
    let stateData
    let oauthRequest = null
    let isAdminLogin = false
    try {
      stateData = parseOAuthCallbackState(state)
      oauthRequest = stateData.oauth_request || null
      isAdminLogin = stateData.admin_login === true
      
      logger.info('Google callback state decoded', {
        hasCsrf: !!stateData.csrf,
        hasOAuthRequest: !!oauthRequest,
        isAdminLogin,
      })
    } catch (err) {
      logger.error('Failed to decode Google state', { error: err.message })
      return res.status(400).json({ error: 'Invalid state parameter' })
    }
    
    const csrfValidation = validateStateCsrfToken(req, stateData.csrf)
    if (!csrfValidation.valid) {
      logger.warn('Google callback state validation failed', {
        reason: csrfValidation.reason,
        hasOAuthRequest: !!oauthRequest,
        isAdminLogin,
      })

      const message = encodeURIComponent('Login session expired or state is invalid. Please try again.')
      const errorCode = 'google_invalid_state'
      if (isAdminLogin) {
        return res.redirect(`/admin?error=${errorCode}&message=${message}`)
      }
      return res.redirect(`/?error=${errorCode}&message=${message}`)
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
      return res.redirect(`/?error=google_no_email&message=${encodeURIComponent('Google account must have a verified email address')}`)
    }

    // WHAT: Check if this is an admin login attempt
    // WHY: Allow admin users to login with Google OAuth
    if (isAdminLogin) {
      // Check if the Google email matches an admin user
      const adminUser = await findUserByEmail(googleProfile.email)
      
      if (!adminUser) {
        logger.warn('Admin login attempt with non-admin Google account', {
          email: googleProfile.email,
          googleId: googleProfile.id,
        })
        return res.redirect('/admin?error=not_admin&message=' + encodeURIComponent('This Google account is not authorized for admin access'))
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
    const { user, isNewUser } = await linkOrCreateUser(googleProfile)

    // WHAT: Create public user session in MongoDB
    // WHY: Track logged-in users with server-side session management
    const metadata = {
      ip: req.headers['x-forwarded-for'] || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
      loginMethod: 'google',
    }

    let sessionToken
    try {
      sessionToken = await createPublicSession(user.id, metadata)
    } catch (sessionError) {
      // WHAT: A disabled account is sent to the login page with the plain message.
      if (isAccountDisabledError(sessionError)) return res.redirect(302, accountDisabledLoginPath(oauthRequest))
      throw sessionError
    }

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
    
    if (oauthRequest) {
      // WHAT: Continue OAuth flow by redirecting to authorization endpoint
      // WHY: User logged in via Google during OAuth client authorization
      // HOW: Decode oauth_request and build authorization URL
      try {
        const base64 = oauthRequest.replace(/-/g, '+').replace(/_/g, '/')
        const decoded = JSON.parse(decodeURIComponent(escape(atob(base64))))
        
        logger.info('Continuing OAuth flow after Google login', {
          userId: user.id,
          clientId: decoded.client_id,
          redirectUri: decoded.redirect_uri,
        })
        
        const params = new URLSearchParams({
          response_type: decoded.response_type,
          client_id: decoded.client_id,
          redirect_uri: decoded.redirect_uri,
          scope: decoded.scope,
          state: decoded.state,
        })

        if (decoded.nonce) {
          params.set('nonce', decoded.nonce)
        }

        // Add PKCE parameters if present
        if (decoded.code_challenge) {
          params.set('code_challenge', decoded.code_challenge)
          params.set('code_challenge_method', decoded.code_challenge_method || 'S256')
        }

        // WHAT: Never forward prompt=login back into this retry call.
        // WHY: authorize.js treats prompt=login as "always show the login
        //     form," unconditionally, before it even checks whether the
        //     user is now authenticated -- forwarding it here after a
        //     successful Google login sends the user straight back to the
        //     login form again, forever. Re-authentication just happened;
        //     that job is done. Other prompt values (consent, select_account)
        //     still have meaning post-login and are preserved.
        if (decoded.prompt && decoded.prompt !== 'login') {
          params.set('prompt', decoded.prompt)
        }

        if (decoded.provider) {
          params.set('provider', decoded.provider)
        }

        if (decoded.login_hint) {
          params.set('login_hint', decoded.login_hint)
        }

        const authUrl = `/api/oauth/authorize?${params.toString()}`
        return res.redirect(302, authUrl)
      } catch (err) {
        logger.error('Failed to decode oauth_request in Google callback', {
          error: err.message,
          userId: user.id,
        })
        // Fall through to regular redirect
      }
    }
    
    // Regular login - go to home page
    const redirectUrl = '/?login=success'

    return res.redirect(302, redirectUrl)

  } catch (error) {
    logger.error('Google callback error', {
      error: error.message,
      stack: error.stack,
    })

    return res.redirect(`/?error=google_callback_failed&message=${encodeURIComponent('Google login failed. Please try again.')}`)
  }
}
