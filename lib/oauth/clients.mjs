/**
 * OAuth2 Client Management Module
 * 
 * Handles CRUD operations for OAuth2 client registrations.
 * Clients represent external applications (like narimato.com) that want to authenticate users via our SSO.
 * 
 * Security:
 * - Client secrets are hashed with bcrypt before storage
 * - Client secrets are only shown once at creation time
 * - Redirect URIs are validated strictly (exact match, no wildcards)
 */

import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { getDb } from '../db.mjs'
import { validatePostLogoutRedirectUris } from '../redirectPolicy.mjs'
import logger from '../logger.mjs'
import { isPkceRequired } from './pkce.mjs'
import { updateClientBranding, BrandingNotFoundError } from './branding.mjs'

/**
 * classify - eligibility rules for the client_credentials (machine-to-machine) grant.
 *
 * WHAT: Decides whether an OAuth client may hold client_credentials.
 * WHY: The grant authenticates with client_secret alone - a public client
 *      (token_endpoint_auth_method: 'none') ships in a browser/mobile bundle, so any
 *      secret it holds is readable by anyone; a suspended or previously-excluded client
 *      must not silently regain a standing machine credential.
 *
 * Moved here (was previously defined only in scripts/enable-m2m-clients.mjs) so both the
 * one-off enablement script and the admin-UI update/registration path enforce the exact
 * same rule instead of two copies that could drift apart. The script re-exports this for
 * backward compatibility with its existing import path and test.
 *
 * @param {Object} client - fields checked: m2m_excluded, status, token_endpoint_auth_method, client_secret
 * @returns {{eligible: boolean, reason: string|null}}
 */
export function classify(client) {
  if (client.m2m_excluded) {
    return { eligible: false, reason: 'excluded from machine access by a previous revocation' }
  }
  if (client.status !== 'active') {
    return { eligible: false, reason: `status is ${client.status}, not active` }
  }
  if (client.token_endpoint_auth_method === 'none') {
    return { eligible: false, reason: 'public client (token_endpoint_auth_method: none) - cannot hold a secret' }
  }
  if (!client.client_secret) {
    return { eligible: false, reason: 'no client_secret on record - nothing to authenticate with' }
  }
  return { eligible: true, reason: null }
}

const BCRYPT_ROUNDS = 12

/**
 * Register a new OAuth2 client
 * 
 * @param {Object} clientData
 * @param {string} clientData.name - Display name of the app (e.g., "Narimato")
 * @param {string} clientData.description - Brief description of the app
 * @param {string[]} clientData.redirect_uris - Allowed redirect URIs (must be exact matches)
 * @param {string[]} clientData.allowed_scopes - Scopes this client can request (e.g., ['openid', 'profile', 'email'])
 * @param {string[]} clientData.grant_types - OAuth2 grant types (default: ['authorization_code', 'refresh_token'])
 * @param {string} clientData.token_endpoint_auth_method - Authentication method (default: 'client_secret_post')
 * @param {string} clientData.owner_user_id - UUID of admin user who created this client
 * @param {boolean} [clientData.require_pkce] - Whether PKCE is required (default: false for confidential clients, always true for public ones)
 * @param {string} [clientData.logo_uri] - Optional logo URL
 * @param {string} [clientData.homepage_uri] - Optional homepage URL
 * @param {boolean} [clientData.preserve_initiating_origin] - Return the user to whichever
 *   registered domain they started on, rather than the one the app hardcoded into
 *   redirect_uri. Only for one application served on several domains. See
 *   lib/oauth/redirectOrigin.mjs.
 * @returns {Promise<{client: Object, client_secret: string}>} - Returns client object and plaintext secret (only time it's shown)
 *
 * NOTE: The created client's `branding` is always `null`, regardless of any `branding` key
 * present on `clientData` (which is ignored, not merged). Branding is set exclusively
 * through `updateClient()`'s versioned write path - see lib/oauth/branding.mjs.
 */
/**
 * assertOriginPreservationIsMeaningful
 * WHAT: Rejects preserve_initiating_origin on a client whose redirect URIs all share one
 *       origin.
 * WHY:  On a single-origin client the setting can never do anything, so leaving it settable
 *       would let an operator believe multi-domain behaviour is configured when the client
 *       simply has nowhere else to send anyone.
 */
function assertOriginPreservationIsMeaningful(redirectUris) {
  const origins = new Set()
  for (const uri of redirectUris || []) {
    try {
      origins.add(new URL(uri).origin)
    } catch {
      // Malformed URIs are rejected by the dedicated validation above.
    }
  }

  if (origins.size < 2) {
    throw new Error(
      'preserve_initiating_origin requires redirect URIs on at least two different origins - it has no effect on a single-domain client',
    )
  }
}

export async function registerClient(clientData) {
  const {
    name,
    description,
    redirect_uris = [],
    allowed_scopes = ['openid', 'profile', 'email'],
    grant_types = ['authorization_code', 'refresh_token'],
    token_endpoint_auth_method = 'client_secret_post',
    owner_user_id,
    require_pkce = false, // WHAT: PKCE optional for confidential clients (server-side with client_secret)
    logo_uri = null,
    homepage_uri = null,
    preserve_initiating_origin = false,
    post_logout_redirect_uris = [],
  } = clientData

  // Validation
  if (!name || !name.trim()) {
    throw new Error('Client name is required')
  }
  if (!owner_user_id) {
    throw new Error('Owner user ID is required')
  }
  // WHAT: Redirect URIs are required only for grants that actually redirect a browser.
  // WHY: client_credentials has no user agent and no redirect leg (RFC 6749 s4.4), so a
  //      machine-only client has nowhere to redirect to. Demanding a URI here forced a
  //      fake one into the record, which would then be a usable redirect target on a
  //      client that must never participate in a browser flow.
  const REDIRECT_GRANTS = ['authorization_code', 'implicit']
  const usesRedirect = (grant_types || []).some((g) => REDIRECT_GRANTS.includes(g))
  if (usesRedirect && (!redirect_uris || redirect_uris.length === 0)) {
    throw new Error('At least one redirect URI is required')
  }
  if (!allowed_scopes || allowed_scopes.length === 0) {
    throw new Error('At least one scope is required')
  }
  // WHAT: Same eligibility rule as updateClient (see comment there) - checked against the
  // record as it will exist once created. status/client_secret aren't assigned yet at this
  // point in registration, so check the fields classify() actually needs directly rather
  // than building a partial fake record.
  if ((grant_types || []).includes('client_credentials') && (require_pkce || token_endpoint_auth_method === 'none')) {
    throw new Error('client_credentials cannot be enabled on a public client - it has no client_secret to authenticate with')
  }

  // Validate redirect URIs (must be HTTPS in production)
  for (const uri of redirect_uris || []) {
    try {
      const url = new URL(uri)
      if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
        throw new Error(`Redirect URI must use HTTPS in production: ${uri}`)
      }
      // No localhost in production
      if (process.env.NODE_ENV === 'production' && url.hostname === 'localhost') {
        throw new Error(`Localhost redirect URIs not allowed in production: ${uri}`)
      }
    } catch (err) {
      throw new Error(`Invalid redirect URI: ${uri} - ${err.message}`)
    }
  }

  if (preserve_initiating_origin) {
    assertOriginPreservationIsMeaningful(redirect_uris)
  }

  // WHAT: Exact URIs the OIDC logout endpoint may return to (lib/redirectPolicy.mjs).
  validatePostLogoutRedirectUris(post_logout_redirect_uris)

  // Generate client_id and client_secret
  const client_id = randomUUID()
  const client_secret = randomUUID() // Plain UUID as secret (will be hashed)
  const client_secret_hash = await bcrypt.hash(client_secret, BCRYPT_ROUNDS)

  const now = new Date().toISOString()

  const client = {
    client_id,
    client_secret: client_secret_hash, // Store hashed version
    name: name.trim(),
    description: description?.trim() || '',
    redirect_uris,
    allowed_scopes,
    grant_types,
    token_endpoint_auth_method,
    require_pkce: isPkceRequired({ require_pkce, token_endpoint_auth_method }), // always true for a public client
    status: 'active',
    owner_user_id,
    logo_uri,
    homepage_uri,
    preserve_initiating_origin,
    post_logout_redirect_uris: post_logout_redirect_uris || [],
    // WHAT: Always null on create, regardless of any `branding` key on clientData.
    // WHY: Branding is versioned and validated exclusively through
    //      updateClientBranding() (lib/oauth/branding.mjs) - creation never seeds
    //      a non-null value, so "branding starts null" is a true invariant
    //      enforced in exactly one place.
    branding: null,
    created_at: now,
    updated_at: now,
  }

  try {
    const db = await getDb()
    const result = await db.collection('oauthClients').insertOne(client)

    logger.info('OAuth client registered', {
      client_id,
      name: client.name,
      owner_user_id,
      redirect_uris,
      allowed_scopes,
    })

    // Return client data WITHOUT the hashed secret, but WITH the plaintext secret (only time it's exposed)
    const { client_secret: _secret, ...clientWithoutSecret } = client
    return {
      client: { ...clientWithoutSecret, _id: result.insertedId },
      client_secret, // Return plaintext secret ONCE
    }
  } catch (error) {
    logger.error('Failed to register OAuth client', { error: error.message, name })
    throw error
  }
}

/**
 * Get OAuth2 client by client_id
 * 
 * @param {string} clientId - Client ID (UUID)
 * @param {boolean} includeSecret - Whether to include the hashed secret (default: false)
 * @returns {Promise<Object|null>} - Client object or null if not found
 */
export async function getClient(clientId, includeSecret = false) {
  if (!clientId) {
    throw new Error('Client ID is required')
  }

  try {
    const db = await getDb()
    const client = await db.collection('oauthClients').findOne({ client_id: clientId })

    if (!client) {
      return null
    }

    // Remove sensitive data unless explicitly requested
    if (!includeSecret) {
      const { client_secret, ...safeClient } = client
      return safeClient
    }

    return client
  } catch (error) {
    logger.error('Failed to get OAuth client', { error: error.message, clientId })
    throw error
  }
}

/**
 * Verify client credentials (for token endpoint authentication)
 * 
 * @param {string} clientId - Client ID
 * @param {string} clientSecret - Plaintext client secret
 * @returns {Promise<Object|null>} - Client object if credentials valid, null otherwise
 */
export async function verifyClient(clientId, clientSecret) {
  if (!clientId || !clientSecret) {
    return null
  }

  try {
    const client = await getClient(clientId, true) // Include hashed secret

    if (!client || client.status !== 'active') {
      logger.warn('Client verification failed: client not found or inactive', { clientId })
      return null
    }

    // Compare plaintext secret with hashed version
    const isValid = await bcrypt.compare(clientSecret, client.client_secret)

    if (!isValid) {
      logger.warn('Client verification failed: invalid secret', { clientId })
      return null
    }

    logger.info('Client verified successfully', { clientId, name: client.name })

    // Return client without secret
    const { client_secret, ...safeClient } = client
    return safeClient
  } catch (error) {
    logger.error('Failed to verify client', { error: error.message, clientId })
    return null
  }
}

/**
 * List all OAuth2 clients (admin only)
 * 
 * @param {Object} filters
 * @param {string} [filters.status] - Filter by status ('active', 'suspended')
 * @param {string} [filters.owner_user_id] - Filter by owner
 * @returns {Promise<Object[]>} - Array of client objects (without secrets)
 */
export async function listClients(filters = {}) {
  const { status, owner_user_id } = filters

  try {
    const db = await getDb()
    const query = {}

    if (status) {
      query.status = status
    }
    if (owner_user_id) {
      query.owner_user_id = owner_user_id
    }

    const clients = await db
      .collection('oauthClients')
      .find(query)
      .project({ client_secret: 0 }) // Exclude secret from results
      .sort({ created_at: -1 })
      .toArray()

    return clients
  } catch (error) {
    logger.error('Failed to list OAuth clients', { error: error.message, filters })
    throw error
  }
}

/**
 * Update OAuth2 client
 *
 * @param {string} clientId - Client ID
 * @param {Object} updates - Fields to update. A `branding` key is handled separately
 *   from every other field (see below), never via the flat whole-value $set loop.
 * @param {string} [updatedBy] - Authenticated admin user id, required whenever
 *   `updates.branding` is present; recorded as `branding.updated_by`. Passed as its
 *   own parameter, not read from `updates`, so it can never be set from client input.
 * @returns {Promise<Object>} - Updated client object
 *
 * BRANDING: `updates.branding`, when present, is delegated whole to
 * `updateClientBranding()` (lib/oauth/branding.mjs) instead of the flat allowedFields
 * loop below - that loop's semantics (whole-value replace, no validation) are wrong for
 * a nested, versioned, partially-updatable sub-document. Within `branding`, omitting a
 * key leaves it unchanged; an explicit `null` clears it. `updates.expected_version` is
 * required whenever `updates.branding` is present and must match the client's current
 * `branding.version` (or `0` for a client that has never had branding set) - a mismatch
 * throws `BrandingVersionConflictError` and the branding write does not apply. The
 * branding write is attempted first, before any other field in the same call: if it
 * throws, the whole call fails and no other field is touched, so a version conflict on
 * branding can never leave a non-branding field silently applied on its own.
 */
export async function updateClient(clientId, updates, updatedBy) {
  if (!clientId) {
    throw new Error('Client ID is required')
  }

  // Only allow updating specific fields. 'branding' is recognized here so an
  // unrecognized key is still rejected the same way as before, but its value is
  // never assigned via the flat loop two lines below - see hasBrandingPatch.
  const allowedFields = [
    'name',
    'description',
    'redirect_uris',
    'allowed_scopes',
    'grant_types',
    'token_endpoint_auth_method',
    'require_pkce',
    'status',
    'logo_uri',
    'homepage_uri',
    'preserve_initiating_origin',
    'post_logout_redirect_uris',
    'branding',
  ]

  const hasBrandingPatch = Object.prototype.hasOwnProperty.call(updates, 'branding') && allowedFields.includes('branding')

  const updateData = {}
  for (const [key, value] of Object.entries(updates)) {
    if (key === 'branding') continue // handled separately by updateClientBranding()
    if (allowedFields.includes(key)) {
      updateData[key] = value
    }
  }

  if (Object.keys(updateData).length === 0 && !hasBrandingPatch) {
    throw new Error('No valid fields to update')
  }

  // Validate redirect_uris if being updated
  if (updateData.redirect_uris) {
    for (const uri of updateData.redirect_uris) {
      try {
        const url = new URL(uri)
        if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
          throw new Error(`Redirect URI must use HTTPS in production: ${uri}`)
        }
      } catch (err) {
        throw new Error(`Invalid redirect URI: ${uri} - ${err.message}`)
      }
    }
  }

  if (Object.prototype.hasOwnProperty.call(updateData, 'post_logout_redirect_uris')) {
    updateData.post_logout_redirect_uris = validatePostLogoutRedirectUris(updateData.post_logout_redirect_uris)
  }

  try {
    const db = await getDb()

    // First, verify client exists
    const existingClient = await db.collection('oauthClients').findOne({ client_id: clientId })
    if (!existingClient) {
      // WHAT: A branding write against a missing client gets a correct, typed 404.
      // WHY: The pre-existing plain-Error path below maps to a generic 500 at the
      //      route layer (a known, pre-existing inconsistency - see docs/ARCHITECTURE.md)
      //      that this change does not fix for non-branding fields, but must not repeat
      //      for the new branding path.
      if (hasBrandingPatch) {
        throw new BrandingNotFoundError()
      }
      throw new Error('Client not found')
    }

    let brandingResult = null
    if (hasBrandingPatch) {
      brandingResult = await updateClientBranding(clientId, updates.branding, {
        expectedVersion: updates.expected_version,
        updatedBy,
        existingClient,
      })
    }

    if (Object.keys(updateData).length > 0) {
      updateData.updated_at = new Date().toISOString()

      // WHAT: client_credentials authenticates with client_secret alone - reuse the same
      // eligibility rule scripts/enable-m2m-clients.mjs already enforces (and tests, in
      // __tests__/m2m-client-eligibility.test.js) rather than a second, drift-prone copy.
      // WHY: computed against the *effective* post-update record (grant_types is the only
      // field this check needs that a single PATCH could be changing).
      // Same "effective record" reasoning as the grant_types check below: either field can be
      // changing in this very PATCH, so both must be read post-update.
      const effectivePreserveOrigin = 'preserve_initiating_origin' in updateData
        ? updateData.preserve_initiating_origin
        : existingClient.preserve_initiating_origin
      if (effectivePreserveOrigin) {
        const effectiveRedirectUris = 'redirect_uris' in updateData
          ? updateData.redirect_uris
          : existingClient.redirect_uris
        assertOriginPreservationIsMeaningful(effectiveRedirectUris)
      }

      // WHAT: A public client always needs PKCE, also when only one of the two fields is sent.
      const effectiveAuthMethod = 'token_endpoint_auth_method' in updateData
        ? updateData.token_endpoint_auth_method
        : existingClient.token_endpoint_auth_method
      if (effectiveAuthMethod === 'none') updateData.require_pkce = true

      const effectiveGrantTypes = 'grant_types' in updateData ? updateData.grant_types : existingClient.grant_types
      if ((effectiveGrantTypes || []).includes('client_credentials')) {
        const { eligible, reason } = classify({ ...existingClient, token_endpoint_auth_method: effectiveAuthMethod })
        if (!eligible) {
          throw new Error(`client_credentials cannot be enabled on this client: ${reason}`)
        }
      }

      // Update the client
      const updateResult = await db
        .collection('oauthClients')
        .updateOne(
          { client_id: clientId },
          { $set: updateData }
        )

      if (updateResult.matchedCount === 0) {
        throw new Error('Client not found')
      }
    }

    // Fetch and return the updated client - always a fresh read so the response
    // reflects both the branding write (if any) and the flat-field write (if any).
    const updatedClient = await db
      .collection('oauthClients')
      .findOne(
        { client_id: clientId },
        { projection: { client_secret: 0 } }
      )

    logger.info('OAuth client updated', {
      clientId,
      updates: Object.keys(updateData),
      brandingUpdated: hasBrandingPatch,
      brandingVersion: brandingResult?.version,
    })
    return updatedClient
  } catch (error) {
    logger.error('Failed to update OAuth client', { error: error.message, clientId })
    throw error
  }
}

/**
 * Regenerate client secret
 * 
 * WHAT: Generates a new client secret and replaces the old one
 * WHY: Required when secret is compromised or lost
 * HOW: Generates new UUID secret, hashes it, updates database, returns plaintext ONCE
 * 
 * WARNING: This will invalidate the old secret immediately.
 * All existing refresh tokens remain valid, but new token requests will need the new secret.
 * 
 * @param {string} clientId - Client ID
 * @returns {Promise<{client: Object, client_secret: string}>} - Updated client and new plaintext secret
 */
export async function regenerateClientSecret(clientId) {
  if (!clientId) {
    throw new Error('Client ID is required')
  }

  try {
    // WHAT: Generate new secret and hash it
    const client_secret = randomUUID() // Plain UUID as secret
    const client_secret_hash = await bcrypt.hash(client_secret, BCRYPT_ROUNDS)
    const now = new Date().toISOString()

    const db = await getDb()
    
    // WHAT: Update client with new hashed secret
    const result = await db
      .collection('oauthClients')
      .findOneAndUpdate(
        { client_id: clientId },
        { 
          $set: { 
            client_secret: client_secret_hash,
            updated_at: now,
          } 
        },
        { returnDocument: 'after', projection: { client_secret: 0 } }
      )

    // FIXED: MongoDB driver compatibility - handle both result structures
    const updatedClient = result?.value || result
    
    if (!updatedClient) {
      throw new Error('Client not found')
    }

    logger.warn('OAuth client secret regenerated', { 
      clientId, 
      name: updatedClient.name,
      message: 'Old secret is now invalid' 
    })

    // WHAT: Return client without hashed secret, but with plaintext secret (only time it's shown)
    return {
      client: updatedClient,
      client_secret, // Return plaintext secret ONCE
    }
  } catch (error) {
    logger.error('Failed to regenerate client secret', { error: error.message, clientId })
    throw error
  }
}

/**
 * Delete OAuth2 client
 * 
 * WARNING: This will invalidate all tokens issued to this client.
 * Consider setting status to 'suspended' instead for soft deletion.
 * 
 * @param {string} clientId - Client ID
 * @returns {Promise<boolean>} - True if deleted, false if not found
 */
export async function deleteClient(clientId) {
  if (!clientId) {
    throw new Error('Client ID is required')
  }

  try {
    const db = await getDb()
    const result = await db.collection('oauthClients').deleteOne({ client_id: clientId })

    if (result.deletedCount === 0) {
      return false
    }

    logger.warn('OAuth client deleted', { clientId })
    return true
  } catch (error) {
    logger.error('Failed to delete OAuth client', { error: error.message, clientId })
    throw error
  }
}

/**
 * Validate redirect URI against client's registered URIs
 * 
 * @param {string} clientId - Client ID
 * @param {string} redirectUri - Redirect URI to validate
 * @returns {Promise<boolean>} - True if valid, false otherwise
 */
export async function validateRedirectUri(clientId, redirectUri) {
  if (!clientId || !redirectUri) {
    return false
  }

  try {
    const client = await getClient(clientId)

    if (!client || client.status !== 'active') {
      return false
    }

    // Exact match required (no wildcards or partial matches for security)
    return client.redirect_uris.includes(redirectUri)
  } catch (error) {
    logger.error('Failed to validate redirect URI', { error: error.message, clientId, redirectUri })
    return false
  }
}

/**
 * Check if client supports a specific scope
 * 
 * @param {string} clientId - Client ID
 * @param {string} scope - Scope to check (space-separated string or single scope)
 * @returns {Promise<boolean>} - True if all scopes are allowed, false otherwise
 */
export async function validateClientScopes(clientId, scope) {
  if (!clientId || !scope) {
    return false
  }

  try {
    const client = await getClient(clientId)

    if (!client || client.status !== 'active') {
      return false
    }

    // Parse requested scopes
    const requestedScopes = scope.split(' ').filter(Boolean)

    // Check if all requested scopes are in the client's allowed_scopes
    return requestedScopes.every(s => client.allowed_scopes.includes(s))
  } catch (error) {
    logger.error('Failed to validate client scopes', { error: error.message, clientId, scope })
    return false
  }
}

/**
 * Get all OAuth clients (admin UI helper)
 * WHAT: Returns all active OAuth clients with minimal fields needed for admin UI
 * WHY: Admin UI needs to show all apps when managing user permissions
 * 
 * @returns {Promise<Object[]>} Array of client objects with essential fields only
 */
export async function getAllClients() {
  try {
    const db = await getDb()
    
    // WHAT: Query for active clients only with limited projection
    // WHY: Admin UI only needs basic info (name, ID) to display app list
    const clients = await db
      .collection('oauthClients')
      .find({ status: 'active' })
      .project({
        client_id: 1,
        name: 1,
        description: 1,
        logo_uri: 1,
        homepage_uri: 1,
      })
      .sort({ name: 1 }) // WHAT: Sort alphabetically by name for UI consistency
      .toArray()
    
    // WHAT: Map to clean DTO format
    // WHY: Consistent field naming (clientId vs client_id) for client code
    return clients.map(c => ({
      clientId: c.client_id,
      name: c.name,
      description: c.description || '',
      logoUrl: c.logo_uri || null,
      homepageUrl: c.homepage_uri || null,
    }))
  } catch (error) {
    logger.error('Failed to get all OAuth clients', { error: error.message })
    throw error
  }
}
