/**
 * Facebook OAuth Callback Endpoint
 * 
 * GET /api/auth/facebook/callback - Handle Facebook OAuth redirect
 * 
 * WHAT: Receives authorization code from Facebook, creates user session
 * WHY: Complete Facebook Login OAuth flow
 * HOW: Exchange code → fetch profile → link/create user → create session → redirect
 * 
 * Query Parameters:
 * - code: Authorization code from Facebook
 * - state: CSRF protection token (must match session state)
 * - error: OAuth error code (if user denied)
 * - error_description: Human-readable error message
 */

import { exchangeCodeForToken, getFacebookUserProfile, linkOrCreateUser } from '../../../../lib/facebook.mjs'
import { createPublicSession, setPublicSessionCookie } from '../../../../lib/publicSessions.mjs'
import { isAccountDisabledError, accountDisabledLoginPath } from '../../../../lib/userStatus.mjs'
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
    // WHAT: Decode state parameter to extract CSRF token and OAuth request
    // WHY: Read first, so a person who stops here keeps the app they came from
    let stateData = null
    try {
      if (state) stateData = parseOAuthCallbackState(state)
    } catch (err) {
      logger.error('Failed to decode Facebook state', { error: err.message })
    }
    oauthRequest = stateData?.oauth_request || null

    // WHAT: Facebook answered with an error (mostly: the person pressed Cancel)
    if (error) {
      logger.warn('Facebook OAuth error', { error, error_description })
      return res.redirect(loginErrorPath(error === 'access_denied' ? 'facebook_cancelled' : 'facebook_failed', oauthRequest))
    }

    if (!code || !stateData) {
      return res.redirect(loginErrorPath('facebook_invalid_state', oauthRequest))
    }

    const csrfValidation = validateStateCsrfToken(req, stateData.csrf)
    if (!csrfValidation.valid) {
      logger.warn('Facebook callback state validation failed', {
        reason: csrfValidation.reason,
        hasOAuthRequest: !!oauthRequest,
      })
      return res.redirect(loginErrorPath('facebook_invalid_state', oauthRequest))
    }

    clearCsrfCookie(res)

    const redirectUri = getSocialCallbackRedirectUri(
      req,
      (process.env.SSO_FACEBOOK_REDIRECT_URI ?? process.env.FACEBOOK_REDIRECT_URI),
      '/api/auth/facebook/callback'
    )

    // WHAT: Exchange authorization code for access token
    // WHY: Need access token to fetch user profile from Facebook
    const tokenData = await exchangeCodeForToken(code, redirectUri)
    
    if (!tokenData.access_token) {
      throw new Error('Failed to obtain access token from Facebook')
    }

    // WHAT: Fetch user profile from Facebook Graph API
    // WHY: Need email and name to create/link user account
    const facebookProfile = await getFacebookUserProfile(tokenData.access_token)

    if (!facebookProfile.email) {
      logger.error('Facebook profile missing email', { facebookId: facebookProfile.id })
      return res.redirect(loginErrorPath('facebook_no_email', oauthRequest))
    }

    // WHAT: Link Facebook account to existing user or create new user
    // WHY: Maintain single user identity across login methods
    const { user, isNewUser, confirmByEmail } = await linkOrCreateUser(facebookProfile, {
      redirectUri: authorizeUrlFrom(oauthRequest),
    })
    if (confirmByEmail) {
      return res.redirect(302, withContinuation('/link-account/check-inbox?provider=facebook', { oauthRequest }))
    }

    // WHAT: Create public user session in MongoDB
    // WHY: Track logged-in users with server-side session management
    const metadata = {
      ip: req.headers['x-forwarded-for'] || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
      loginMethod: 'facebook',
    }

    const sessionToken = await createPublicSession(user.id, metadata)

    // WHAT: Set session cookie with Domain attribute for subdomain sharing
    // WHY: Enable SSO across *.doneisbetter.com
    setPublicSessionCookie(res, sessionToken)

    logger.info('Facebook login successful', {
      userId: user.id,
      email: user.email,
      isNewUser,
      facebookId: facebookProfile.id,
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

    logger.error('Facebook callback error', {
      error: error.message,
      stack: error.stack,
    })

    return res.redirect(loginErrorPath('facebook_failed', oauthRequest))
  }
}
