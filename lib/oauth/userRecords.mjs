/**
 * lib/oauth/userRecords.mjs — what the OAuth flow keeps about one user
 * WHAT: Removes all of it (the account is deleted) or ends it for one app (the user revokes it).
 * WHY: These records carry the user as `user_id`, while sessions and permissions use `userId`.
 *      One place knows the shape, so a deletion cannot miss them.
 */
import { getDb } from '../db.mjs'
import { SCOPE_DEFINITIONS } from './scopes.mjs'
import { revokeUserRefreshTokens } from './tokens.mjs'

/**
 * purgeOAuthRecords
 * @returns {Promise<{codes: number, refreshTokens: number, consents: number}>}
 */
export async function purgeOAuthRecords(db, userId) {
  if (!userId || typeof userId !== 'string') throw new Error('userId is required')
  const [codes, refreshTokens, consents] = await Promise.all(
    ['authorizationCodes', 'refreshTokens', 'userConsents'].map((name) => db.collection(name).deleteMany({ user_id: userId }))
  )
  return {
    codes: codes.deletedCount,
    refreshTokens: refreshTokens.deletedCount,
    consents: consents.deletedCount,
  }
}

/**
 * revokeClientForUser
 * WHAT: Ends the consent, the refresh tokens and the codes not used yet of one app.
 * @returns {Promise<{consentRevoked: boolean, refreshTokens: number}>}
 */
export async function revokeClientForUser(userId, clientId) {
  const db = await getDb()
  const now = new Date().toISOString()
  const consent = await db.collection('userConsents').updateOne(
    { user_id: userId, client_id: clientId, revoked_at: null },
    { $set: { revoked_at: now } }
  )
  await db.collection('authorizationCodes').updateMany(
    { user_id: userId, client_id: clientId, used_at: null },
    { $set: { used_at: now } }
  )
  const refreshTokens = await revokeUserRefreshTokens(userId, clientId, 'user_revoked_access')
  return { consentRevoked: consent.modifiedCount > 0, refreshTokens }
}

/**
 * listAuthorizedClients
 * WHAT: The apps this user allowed and has not revoked, newest first.
 */
export async function listAuthorizedClients(userId) {
  const db = await getDb()
  const consents = await db.collection('userConsents')
    .find({ user_id: userId, revoked_at: null })
    .sort({ granted_at: -1 })
    .toArray()
  const clientIds = consents.map((consent) => consent.client_id)
  const [clients, tokens] = await Promise.all([
    db.collection('oauthClients').find({ client_id: { $in: clientIds } }).toArray(),
    db.collection('refreshTokens').find({ user_id: userId, client_id: { $in: clientIds } }).sort({ created_at: 1 }).toArray(),
  ])
  const names = new Map(clients.map((client) => [client.client_id, client.name]))
  const lastUsed = new Map(tokens.map((token) => [token.client_id, token.last_used_at || token.created_at]))

  return consents.map((consent) => ({
    clientId: consent.client_id,
    clientName: names.get(consent.client_id) || consent.client_id,
    scope: consent.scope,
    scopeNames: (consent.scope || '').split(' ').filter(Boolean).map((id) => SCOPE_DEFINITIONS[id]?.name || id),
    grantedAt: consent.granted_at,
    lastUsedAt: lastUsed.get(consent.client_id) || null,
  }))
}
