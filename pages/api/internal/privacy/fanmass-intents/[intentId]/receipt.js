import { getDb } from '../../../../../../lib/db.mjs'
import { FanmassIntentError, recordFanmassReceipt } from '../../../../../../lib/privacy/fanmassIntents.mjs'
import { assertTargetClient, requirePrivacyActor, setPrivateResponseHeaders } from '../../../../../../lib/privacy/http.mjs'
import logger from '../../../../../../lib/logger.mjs'

export default async function handler(req, res) {
  setPrivateResponseHeaders(res)
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  const actor = await requirePrivacyActor(req, res, { scope: 'sso:privacy.write' })
  if (!actor || !assertTargetClient(actor, 'fanmass', res)) return
  try {
    const intent = await recordFanmassReceipt({ db: await getDb(), intentId: req.query?.intentId, body: req.body })
    logger.info('Fanmass erasure receipt', { event: 'privacy_fanmass_receipt', requestId: intent.requestId, intentId: intent.intentId, status: intent.receipt.status })
    return res.status(200).json({ success: true, intent: { intentId: intent.intentId, state: intent.state } })
  } catch (error) {
    if (error instanceof FanmassIntentError) {
      if (error.status === 409) logger.warn('Fanmass erasure receipt refused', { event: 'privacy_fanmass_receipt_conflict', intentId: req.query.intentId })
      return res.status(error.status).json({ error: error.code })
    }
    logger.error('Fanmass erasure receipt failed', { event: 'privacy_fanmass_receipt_failed' })
    return res.status(503).json({ error: 'privacy_intents_unavailable' })
  }
}
