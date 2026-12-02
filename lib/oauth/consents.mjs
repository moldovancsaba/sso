/**
 * lib/oauth/consents.mjs — the one writer of `userConsents`
 *
 * WHAT: Upserts a user's consent for one client with a scope that has already been validated
 *       against the client registry.
 * WHY: Two endpoints write consent (`/api/oauth/consent` and the consent decision endpoint).
 *      One writer keeps the record shape identical; callers pass the validated client id and
 *      the final scope, never raw browser input (security-embargo issue 3).
 */
import { getDb } from '../db.mjs'
import { getClient, validateClientScopes } from './clients.mjs'
import { validateScopes, ensureRequiredScopes } from './scopes.mjs'

/**
 * validateConsentInput
 * The client must exist and be active, and every scope must be a known interactive scope that
 * the client may request.
 *
 * @returns {Promise<{valid: true, clientId: string, scope: string} | {valid: false, error: 'invalid_client'|'invalid_scope'}>}
 */
export async function validateConsentInput(clientId, scope) {
  if (typeof clientId !== 'string' || !clientId) return { valid: false, error: 'invalid_client' }
  if (typeof scope !== 'string' || !scope.trim()) return { valid: false, error: 'invalid_scope' }

  const client = await getClient(clientId)
  if (!client || client.status !== 'active') return { valid: false, error: 'invalid_client' }

  const finalScope = ensureRequiredScopes(scope)
  if (!validateScopes(finalScope).valid) return { valid: false, error: 'invalid_scope' }
  if (!(await validateClientScopes(client.client_id, finalScope))) return { valid: false, error: 'invalid_scope' }

  return { valid: true, clientId: client.client_id, scope: finalScope }
}

/**
 * recordUserConsent
 * Field-scoped upsert keyed by {user_id, client_id}; the record shape is unchanged from the
 * previous inline writer.
 */
export async function recordUserConsent(userId, clientId, scope, now = new Date()) {
  const db = await getDb()
  const col = db.collection('userConsents')
  await col.updateOne(
    { user_id: userId, client_id: clientId },
    {
      $set: {
        user_id: userId,
        client_id: clientId,
        scope,
        granted_at: now.toISOString(),
        expires_at: null, // Never expires unless revoked
        revoked_at: null,
      },
    },
    { upsert: true }
  )
  await col.createIndex({ user_id: 1, client_id: 1 }, { unique: true })
}
