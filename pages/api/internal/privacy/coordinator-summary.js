import { getDb } from '../../../../lib/db.mjs'
import { summarizeCoordinator } from '../../../../lib/privacy/coordinatorSummary.mjs'
import { requirePrivacyActor, setPrivateResponseHeaders } from '../../../../lib/privacy/http.mjs'
import logger from '../../../../lib/logger.mjs'

export default async function handler(req, res) {
  setPrivateResponseHeaders(res)
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!await requirePrivacyActor(req, res, { scope: 'sso:privacy.read', admin: true })) return
  try {
    return res.status(200).json({ success: true, ...(await summarizeCoordinator({ db: await getDb() })) })
  } catch {
    logger.error('Privacy coordinator summary failed', { event: 'privacy_coordinator_summary_failed' })
    return res.status(503).json({ error: 'privacy_summary_unavailable' })
  }
}
