/**
 * Client authentication for the client_credentials grant (RFC 6749 s2.3.1).
 *
 * WHAT: reads the client ID and secret from the request body or from an HTTP Basic header.
 * WHY: a caller whose secret is held by a proxy, which can add a header but not edit a body, can
 *      then sign in without ever holding the secret itself. Two methods in one request are
 *      refused, as the RFC requires. Returned values are unverified: verifyClient() decides.
 *
 * @returns {{ok: true, client_id?: string, client_secret?: string} | {ok: false, reason: string}}
 */
export function readClientCredentials(req) {
  const { client_id, client_secret } = req.body || {}
  const [scheme, encoded, ...rest] = (req.headers?.authorization || '').trim().split(/\s+/)
  if (scheme?.toLowerCase() !== 'basic') return { ok: true, client_id, client_secret }

  if (client_secret) return { ok: false, reason: 'Send client credentials by one method only' }

  const malformed = { ok: false, reason: 'Malformed Basic authorization header' }
  if (!encoded || rest.length > 0) return malformed
  const pair = Buffer.from(encoded, 'base64').toString('utf8')
  const colon = pair.indexOf(':')
  if (colon < 1) return malformed

  let id, secret
  try {
    id = decodeURIComponent(pair.slice(0, colon))
    secret = decodeURIComponent(pair.slice(colon + 1))
  } catch {
    return malformed
  }
  if (client_id && client_id !== id) return { ok: false, reason: 'client_id does not match the Basic authorization header' }
  return { ok: true, client_id: id, client_secret: secret }
}
