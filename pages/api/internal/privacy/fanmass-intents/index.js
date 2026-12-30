import { getDb } from '../../../../../lib/db.mjs'
import { leaseFanmassIntents } from '../../../../../lib/privacy/fanmassIntents.mjs'
import { assertTargetClient, requirePrivacyActor, setPrivateResponseHeaders } from '../../../../../lib/privacy/http.mjs'
import logger from '../../../../../lib/logger.mjs'

export default async function handler(req, res) {
  setPrivateResponseHeaders(res)
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  const actor = await requirePrivacyActor(req, res, { scope: 'sso:privacy.write' })
  if (!actor || !assertTargetClient(actor, 'fanmass', res)) return
  const raw = req.query?.limit ?? '10'
  const limit = typeof raw === 'string' && /^\d{1,2}$/.test(raw) ? Number(raw) : 0
  if (limit < 1 || limit > 50) return res.status(400).json({ error: 'invalid_limit' })
  try {
    const intents = await leaseFanmassIntents({ db: await getDb(), limit })
    if (intents.length) logger.info('Fanmass leased erasure intents', { event: 'privacy_fanmass_intents_leased', count: intents.length, clientId: actor.clientId })
    return res.status(200).json({ success: true, intents })
  } catch {
    logger.error('Fanmass intent lease failed', { event: 'privacy_fanmass_intents_failed' })
    return res.status(503).json({ error: 'privacy_intents_unavailable' })
  }
}
