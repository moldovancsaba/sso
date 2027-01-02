/**
 * Facebook OAuth Integration Module
 * 
 * WHAT: Handles Facebook Login OAuth flow for public user authentication
 * WHY: Allow users to sign in with their Facebook accounts instead of passwords
 * HOW: OAuth 2.0 authorization code flow with Facebook Graph API
 * 
 * Flow:
 * 1. User clicks "Login with Facebook" → redirected to Facebook
 * 2. User authorizes app on Facebook
 * 3. Facebook redirects back with authorization code
 * 4. Exchange code for access token
 * 5. Fetch user profile from Facebook
 * 6. Link to existing user or create new user
 * 7. Create session and redirect to client app
 */

import logger from './logger.mjs'
import { signInWithProvider } from './socialSignIn.mjs'
import { buildOAuthCallbackState } from './oauth/callbackState.mjs'

const FACEBOOK_APP_ID = (process.env.SSO_FACEBOOK_APP_ID ?? process.env.FACEBOOK_APP_ID)
const FACEBOOK_APP_SECRET = (process.env.SSO_FACEBOOK_APP_SECRET ?? process.env.FACEBOOK_APP_SECRET)
const FACEBOOK_REDIRECT_URI = (process.env.SSO_FACEBOOK_REDIRECT_URI ?? process.env.FACEBOOK_REDIRECT_URI)

function requireFacebookConfig({ requireSecret = false, redirectUri = null } = {}) {
  if (!FACEBOOK_APP_ID) {
    throw new Error('FACEBOOK_APP_ID environment variable is not set')
  }

  if (requireSecret && !FACEBOOK_APP_SECRET) {
    throw new Error('FACEBOOK_APP_SECRET environment variable is not set')
  }

  if (!(redirectUri || FACEBOOK_REDIRECT_URI)) {
    throw new Error('FACEBOOK_REDIRECT_URI environment variable is not set')
  }
}

/**
 * Generate Facebook OAuth authorization URL
 * 
 * @param {string} csrfToken - CSRF protection token
 * @param {string} oauthRequest - Base64-encoded OAuth request from SSO authorization flow
 * @returns {string} Facebook authorization URL
 */
export function getFacebookAuthUrl(csrfToken, oauthRequest = null, redirectUri = null) {
  requireFacebookConfig({ redirectUri })

  const stateParam = buildOAuthCallbackState({
    csrfToken,
    oauthRequest,
  })
  
  const params = new URLSearchParams({
    client_id: FACEBOOK_APP_ID,
    redirect_uri: redirectUri || FACEBOOK_REDIRECT_URI,
    state: stateParam,
    scope: 'email,public_profile', // Request email and basic profile
    response_type: 'code',
  })

  return `https://www.facebook.com/v18.0/dialog/oauth?${params.toString()}`
}

/**
 * Exchange authorization code for access token
 * 
 * @param {string} code - Authorization code from Facebook callback
 * @returns {Promise<{access_token: string, token_type: string, expires_in: number}>}
 */
export async function exchangeCodeForToken(code, redirectUri = null) {
  requireFacebookConfig({ requireSecret: true, redirectUri })

  const params = new URLSearchParams({
    client_id: FACEBOOK_APP_ID,
    client_secret: FACEBOOK_APP_SECRET,
    redirect_uri: redirectUri || FACEBOOK_REDIRECT_URI,
    code: code,
  })

  const response = await fetch(`https://graph.facebook.com/v18.0/oauth/access_token?${params.toString()}`, {
    method: 'GET',
  })

  if (!response.ok) {
    const error = await response.json()
    logger.error('Facebook token exchange failed', { error })
    throw new Error(`Facebook token exchange failed: ${error.error?.message || response.statusText}`)
  }

  const data = await response.json()
  
  logger.info('Facebook token exchanged successfully')
  
  return data
}

/**
 * Fetch user profile from Facebook Graph API
 * 
 * @param {string} accessToken - Facebook access token
 * @returns {Promise<{id: string, email: string, name: string, picture?: object}>}
 */
export async function getFacebookUserProfile(accessToken) {
  const params = new URLSearchParams({
    fields: 'id,email,name,picture',
    access_token: accessToken,
  })

  const response = await fetch(`https://graph.facebook.com/v18.0/me?${params.toString()}`, {
    method: 'GET',
  })

  if (!response.ok) {
    const error = await response.json()
    logger.error('Facebook profile fetch failed', { error })
    throw new Error(`Facebook profile fetch failed: ${error.error?.message || response.statusText}`)
  }

  const profile = await response.json()
  
  logger.info('Facebook profile fetched', {
    facebookId: profile.id,
    email: profile.email,
    name: profile.name,
  })
  
  return profile
}

/**
 * The account of a Facebook profile (see lib/socialSignIn.mjs for the rule and the answer).
 * Facebook does not say whether it checked the address, so it never counts as verified.
 */
export function linkOrCreateUser({ id, email, name, picture }, options) {
  if (!email) throw new Error('Facebook profile must include email address')
  return signInWithProvider({ provider: 'facebook', providerId: id, email, name, picture: picture?.data?.url, emailVerified: false }, options)
}
