/**
 * lib/oauth/consentPage.mjs — server side of the /oauth/consent page
 *
 * WHAT: `?request_id=<id>` renders the page for that stored request. An old `?request=<blob>`
 *       link (issued before the stored-request change, e.g. a tab open during the deploy) is
 *       decoded here, on the server, and ONLY the OAuth parameters are copied into a
 *       302 to /api/oauth/authorize, which validates everything again. Nothing from the blob is
 *       rendered. A blob over 8 KB, or one that does not decode to an object, answers 400 with
 *       "This link is not valid".
 * WHY: security-embargo issue 3. The page used to decode the blob in the browser and render the
 *      app name, logo and homepage from it, and to navigate to its redirect_uri on Deny.
 */
import { isValidRequestId } from './authorizationRequests.mjs'
import logger from '../logger.mjs'

export const LEGACY_BLOB_MAX_BYTES = 8 * 1024
export const LEGACY_OAUTH_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'scope',
  'state',
  'nonce',
  'code_challenge',
  'code_challenge_method',
]

function first(value) {
  return Array.isArray(value) ? value[0] : value
}

/**
 * legacyRestartLocation
 * @returns {string|null} `/api/oauth/authorize?...` or null when the blob is not usable
 */
export function legacyRestartLocation(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || Buffer.byteLength(raw, 'utf8') > LEGACY_BLOB_MAX_BYTES) return null
  if (!/^[A-Za-z0-9_\-+/=]+$/.test(raw)) return null
  let decoded
  try {
    decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null

  const params = new URLSearchParams()
  for (const key of LEGACY_OAUTH_PARAMS) {
    const value = decoded[key]
    if (typeof value === 'string' && value.length > 0) params.set(key, value)
  }
  if (!params.has('client_id')) return null
  return `/api/oauth/authorize?${params.toString()}`
}

/**
 * consentPageServerProps — the page's getServerSideProps.
 */
export async function consentPageServerProps(context) {
  const query = context?.query || {}
  const requestId = first(query.request_id)

  if (typeof requestId === 'string' && requestId.length > 0) {
    if (isValidRequestId(requestId)) return { props: { requestId, invalidLink: false } }
  } else {
    const legacy = first(query.request)
    if (typeof legacy === 'string' && legacy.length > 0) {
      const location = legacyRestartLocation(legacy)
      logger.info('legacy consent link', {
        event: 'sso_consent_legacy_restart',
        client_id_present: Boolean(location),
        outcome: location ? 'restart' : 'invalid',
      })
      if (location) return { redirect: { destination: location, statusCode: 302 } }
    }
  }

  if (context?.res) context.res.statusCode = 400
  return { props: { requestId: null, invalidLink: true } }
}
