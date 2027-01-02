/**
 * lib/oauth/pkce.mjs — which clients must use PKCE, and with what
 * WHAT: PKCE with S256 is required for a client registered with require_pkce, for every public
 *       client (token_endpoint_auth_method 'none') whatever its require_pkce says, and for the
 *       admin app of this service.
 * WHY: One rule for the authorize, token and registration code.
 */
import { ADMIN_CLIENT_ID } from '../adminAuthFlow.js'

/** An S256 challenge is the base64url form of 32 bytes, without padding. */
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/
/** RFC 7636 section 4.1 */
const CODE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/

export function isPkceRequired(client) {
  return client?.require_pkce === true
    || client?.token_endpoint_auth_method === 'none'
    || client?.client_id === ADMIN_CLIENT_ID
}

export function isS256Challenge(value) {
  return typeof value === 'string' && S256_CHALLENGE.test(value)
}

export function isCodeVerifier(value) {
  return typeof value === 'string' && CODE_VERIFIER.test(value)
}
