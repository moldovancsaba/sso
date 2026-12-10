import { createHash, createPublicKey, verify } from 'node:crypto'
import { getDb } from '../../../lib/db.mjs'
import { verifyAccessToken } from '../../../lib/oauth/tokens.mjs'

const desktop = 'a71aa8dd-9cfa-4e15-bf27-43032c0975f6'
const ed25519Header = Buffer.from('302a300506032b6570032100', 'hex')
const leaseMs = 60000
export const config = { api: { bodyParser: { sizeLimit: '12kb' } } }

// Bind every advertisement to its device key and the current user's access token.
// The directory is a rendezvous service. It never grants project access.
export function advertisement(body, bearer, now) {
  const { key, name, addresses, time, signature } = body || {}
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || typeof name !== 'string' || !name.trim()
    || name.length > 80 || /[\p{C}]/u.test(name) || !Array.isArray(addresses)
    || addresses.length > 20 || !addresses.every(a => typeof a === 'string' && a.length <= 512 && a.startsWith('/'))
    || !Number.isSafeInteger(time) || Math.abs(now - time) > 60000 || typeof signature !== 'string' || !/^[a-f0-9]{128}$/.test(signature)) return null
  const hash = createHash('sha256').update(bearer).digest('hex')
  const data = Buffer.from(JSON.stringify(['sc-presence-v1', hash, key, name, addresses, time]))
  const publicKey = createPublicKey({ format: 'der', type: 'spki', key: Buffer.concat([ed25519Header, Buffer.from(key, 'hex')]) })
  return verify(null, data, publicKey, Buffer.from(signature, 'hex')) ? { key, name, addresses } : null
}

let indexes

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const bearer = /^Bearer ([^ ]+)$/.exec(req.headers.authorization || '')?.[1]
  const token = bearer && await verifyAccessToken(bearer)
  if (token?.client_id !== desktop || token.aud !== desktop || token.token_type !== 'access_token'
    || typeof token.sub !== 'string' || !token.sub || !token.scope?.split(' ').includes('openid')) return res.status(401).end()
  const now = Date.now()
  const device = advertisement(req.body, bearer, now)
  if (!device) return res.status(400).end()
  try {
    const db = await getDb()
    const rows = db.collection('sovereigncodePresence')
    indexes ??= Promise.all([
      rows.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      rows.createIndex({ account: 1, expiresAt: 1 }),
    ]).catch(error => { indexes = undefined; throw error })
    await indexes
    const account = token.sub
    const _id = createHash('sha256').update(JSON.stringify([account, device.key])).digest('hex')
    const expiresAt = new Date(Math.min(token.exp * 1000, now + leaseMs))
    await rows.updateOne({ _id }, { $set: { ...device, account, expiresAt } }, { upsert: true })
    const devices = await rows.find({ account, expiresAt: { $gt: new Date(now) } },
      { projection: { _id: 0, key: 1, name: 1, addresses: 1 } }).limit(256).toArray()
    return res.status(200).json({ devices })
  } catch {
    return res.status(503).json({ error: 'directory_unavailable' })
  }
}
