/**
 * Google OAuth Integration Module
 * 
 * WHAT: Handles Google Sign-In OAuth flow for public user authentication
 * WHY: Allow users to sign in with their Google accounts instead of passwords
 * HOW: OAuth 2.0 authorization code flow with Google APIs
 * 
 * Flow:
 * 1. User clicks "Login with Google" → redirected to Google
 * 2. User authorizes app on Google
 * 3. Google redirects back with authorization code
 * 4. Exchange code for access token
 * 5. Fetch user profile from Google
 * 6. Link to existing user or create new user
 * 7. Create session and redirect to client app
 */

import logger from './logger.mjs'
import { signInWithProvider } from './socialSignIn.mjs'
import { buildOAuthCallbackState } from './oauth/callbackState.mjs'

const GOOGLE_CLIENT_ID = (process.env.SSO_GOOGLE_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID)
const GOOGLE_CLIENT_SECRET = (process.env.SSO_GOOGLE_CLIENT_SECRET ?? process.env.GOOGLE_CLIENT_SECRET)
const GOOGLE_REDIRECT_URI = (process.env.SSO_GOOGLE_REDIRECT_URI ?? process.env.GOOGLE_REDIRECT_URI)

function requireGoogleConfig({ requireSecret = false, redirectUri = null } = {}) {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error('GOOGLE_CLIENT_ID environment variable is not set')
  }

  if (requireSecret && !GOOGLE_CLIENT_SECRET) {
    throw new Error('GOOGLE_CLIENT_SECRET environment variable is not set')
  }

  if (!(redirectUri || GOOGLE_REDIRECT_URI)) {
    throw new Error('GOOGLE_REDIRECT_URI environment variable is not set')
  }
}

/**
 * Generate Google OAuth authorization URL
 * 
 * @param {string} csrfToken - CSRF protection token
 * @param {string} oauthRequest - Base64-encoded OAuth request from SSO authorization flow
 * @param {string} redirectUri - Override redirect URI (for localhost testing)
 * @param {{ prompt?: string, loginHint?: string }} options - Optional Google auth parameters
 * @returns {string} Google authorization URL
 */
export function getGoogleAuthUrl(csrfToken, oauthRequest = null, redirectUri = null, options = {}) {
  requireGoogleConfig({ redirectUri })

  const stateParam = buildOAuthCallbackState({
    csrfToken,
    oauthRequest,
  })
  
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri || GOOGLE_REDIRECT_URI,
    state: stateParam,
    scope: 'openid email profile', // Request email and basic profile (OIDC)
    response_type: 'code',
    access_type: 'online', // Don't need offline access/refresh tokens
  })

  // Optional prompt handling:
  // - omit by default for lower-friction sign-in
  // - use select_account only when caller explicitly requests it
  if (options.prompt) {
    params.set('prompt', options.prompt)
  }

  if (options.loginHint) {
    params.set('login_hint', options.loginHint)
  }

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

/**
 * Exchange authorization code for access token
 * 
 * @param {string} code - Authorization code from Google callback
 * @param {string} redirectUri - Override redirect URI (for localhost testing)
 * @returns {Promise<{access_token: string, id_token: string, token_type: string, expires_in: number}>}
 */
export async function exchangeCodeForToken(code, redirectUri = null) {
  requireGoogleConfig({ requireSecret: true, redirectUri })

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    client_secret: GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri || GOOGLE_REDIRECT_URI,
    code: code,
    grant_type: 'authorization_code',
  })

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  })

  if (!response.ok) {
    const error = await response.json()
    logger.error('Google token exchange failed', { error })
    throw new Error(`Google token exchange failed: ${error.error_description || response.statusText}`)
  }

  const data = await response.json()
  
  logger.info('Google token exchanged successfully')
  
  return data
}

/**
 * Fetch user profile from Google People API
 * 
 * @param {string} accessToken - Google access token
 * @returns {Promise<{id: string, email: string, name: string, picture?: string, email_verified: boolean}>}
 */
export async function getGoogleUserProfile(accessToken) {
  const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
    },
  })

  if (!response.ok) {
    const error = await response.json()
    logger.error('Google profile fetch failed', { error })
    throw new Error(`Google profile fetch failed: ${error.error?.message || response.statusText}`)
  }

  const profile = await response.json()
  
  logger.info('Google profile fetched', {
    googleId: profile.id,
    email: profile.email,
    name: profile.name,
    emailVerified: profile.verified_email,
  })
  
  return profile
}

/**
 * The account of a Google profile (see lib/socialSignIn.mjs for the rule and the answer).
 */
export function linkOrCreateUser({ id, email, name, picture, verified_email }, options) {
  if (!email) throw new Error('Google profile must include email address')
  return signInWithProvider({ provider: 'google', providerId: id, email, name, picture, emailVerified: verified_email === true }, options)
}
