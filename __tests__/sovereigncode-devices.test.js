import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { advertisement } from '../pages/api/sovereigncode/devices.js'

test('presence binds the device, bearer and current advertisement', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')
  const now = Date.now()
  const row = { key, name: 'Studio', addresses: [], time: now }
  const hash = createHash('sha256').update('fixture').digest('hex')
  row.signature = sign(null, Buffer.from(JSON.stringify(['sc-presence-v1', hash, key, row.name, [], now])), privateKey).toString('hex')
  expect(advertisement(row, 'fixture', now)?.name).toBe('Studio')
  expect(advertisement(row, 'another', now)).toBeNull()
  expect(advertisement({ ...row, name: 'other' }, 'fixture', now)).toBeNull()
  expect(advertisement(row, 'fixture', now + 90000)).toBeNull()
})
