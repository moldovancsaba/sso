/**
 * OpenID Connect Discovery Endpoint
 * 
 * GET /.well-known/openid-configuration
 * 
 * This endpoint exposes metadata about the OAuth2/OIDC server,
 * allowing clients to auto-discover endpoints and capabilities.
 * 
 * This is a standard OIDC endpoint that clients can use to configure
 * themselves automatically without hardcoding URLs.
 * 
 * Spec: https://openid.net/specs/openid-connect-discovery-1_0.html
 */

import { runCors } from '../../../lib/cors.mjs'
import { SCOPE_DEFINITIONS } from '../../../lib/oauth/scopes.mjs'
import { getBaseUrl } from '../../../lib/baseUrl.mjs'

export default async function handler(req, res) {
  // Apply CORS
  if (runCors(req, res)) return

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  // WHAT: JWT_ISSUER overrides, then the canonical base URL.
  // WHY: Must resolve identically to lib/oauth/tokens.mjs — discovery advertising
  //      one issuer while tokens carry another makes clients reject every token.
  const baseUrl = (process.env.SSO_JWT_ISSUER ?? process.env.JWT_ISSUER) || getBaseUrl()

  // OIDC Discovery Document
  const discoveryDocument = {
    // Issuer identifier (must match JWT iss claim)
    issuer: baseUrl,

    // OAuth2/OIDC Endpoints
    authorization_endpoint: `${baseUrl}/api/oauth/authorize`,
    token_endpoint: `${baseUrl}/api/oauth/token`,
    userinfo_endpoint: `${baseUrl}/api/oauth/userinfo`,
    jwks_uri: `${baseUrl}/.well-known/jwks.json`,
    
    // Token management endpoints
    revocation_endpoint: `${baseUrl}/api/oauth/revoke`,
    introspection_endpoint: `${baseUrl}/api/oauth/introspect`,

    // Supported response types
    response_types_supported: [
      'code', // Authorization Code Flow
    ],

    // Supported grant types
    grant_types_supported: [
      'authorization_code',
      'refresh_token',
      'client_credentials', // Machine-to-machine; see pages/api/oauth/token.js
    ],

    // Supported subject types
    subject_types_supported: [
      'public', // Subject identifier is the same for all clients
    ],

    // Supported signing algorithms for ID tokens
    id_token_signing_alg_values_supported: [
      'RS256', // RSA signature with SHA-256
    ],

    // WHAT: Supported scopes, derived from the scope table rather than hand-listed.
    // WHY: this array was a second, hand-maintained copy of SCOPE_DEFINITIONS and it had
    //      already drifted once - 5.33.0 had to fix `manage_permissions` being a real,
    //      issuable scope that discovery never advertised. Adding the four resource scopes
    //      in 5.34.0 drifted it again in the same way, and the same way it always will:
    //      whoever adds a scope edits the table and does not think to edit this file.
    //      Deriving it removes the second place to forget.
    scopes_supported: Object.keys(SCOPE_DEFINITIONS),

    // Supported claims in ID tokens
    claims_supported: [
      'sub',
      'iss',
      'aud',
      'exp',
      'iat',
      'name',
      'email',
      'email_verified',
      'updated_at',
    ],

    // Supported authentication methods at token endpoint
    // Public clients use PKCE and token endpoint authentication method none.
    // WHY: pages/api/oauth/token.js reads client_id/client_secret from the request body
    //      and never parses an HTTP Basic Authorization header. Advertising
    //      client_secret_basic made conformant client libraries - which commonly prefer
    //      Basic when it is offered - fail with a confusing "client_id is required" 400.
    token_endpoint_auth_methods_supported: [
      'client_secret_post', // Client credentials in POST body
      'none', // Registered public clients
    ],

    // PKCE support
    code_challenge_methods_supported: [
      'S256', // SHA-256 (recommended)
      'plain', // Plain text (not recommended but supported)
    ],

    // Response modes supported
    response_modes_supported: [
      'query', // Parameters in query string
    ],

    // Token endpoint authentication signing algorithms
    token_endpoint_auth_signing_alg_values_supported: [
      'RS256',
    ],

    // Service documentation URL
    service_documentation: `${baseUrl}/docs`,

    // UI locales supported
    ui_locales_supported: [
      'en-US',
    ],

    // Claims parameter supported
    claims_parameter_supported: false,

    // Request parameter supported
    request_parameter_supported: false,

    // Request URI parameter supported
    request_uri_parameter_supported: false,

    // Require request URI registration
    require_request_uri_registration: false,

    // Prompt values supported
    prompt_values_supported: [
      'none',    // No UI, return error if interaction required
      'login',   // Force re-authentication even if user has session
      'consent', // Force consent screen even if already granted
      'select_account', // Prompt user to select account (treated as consent)
    ],
  }

  // Set cache headers (discovery documents can be cached)
  res.setHeader('Cache-Control', 'public, max-age=3600') // 1 hour
  res.setHeader('Content-Type', 'application/json')

  return res.status(200).json(discoveryDocument)
}
