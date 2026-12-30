import { jest } from '@jest/globals'

// The PIN issued by /api/public/login has to be accepted by /api/public/verify-pin.
const pins = []
const user = { _id: { toString: () => 'mongo-object-id' }, id: 'user-uuid', email: 'jamie@example.test' }
const matches = (doc, query) => Object.entries(query).every(([key, want]) => (want?.$gt ? doc[key] > want.$gt : doc[key] === want))
const collection = {
  insertOne: async (doc) => { pins.push({ _id: pins.length, ...doc }) },
  findOne: async (query, { sort } = {}) => {
    const found = pins.filter((doc) => matches(doc, query))
    if (sort) found.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1) * sort.createdAt)
    return found[0] ?? null
  },
  updateOne: async ({ _id }, { $set, $inc }) => {
    Object.assign(pins[_id], $set)
    if ($inc) pins[_id].attempts += $inc.attempts
  },
}
const createPublicSession = jest.fn(async () => 'session-token')

jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => ({ collection: () => collection }) }))
jest.unstable_mockModule('../lib/publicUsers.mjs', () => ({ findPublicUserByEmail: async () => user, ensurePublicUserId: async (found) => found }))
jest.unstable_mockModule('../lib/publicSessions.mjs', () => ({ createPublicSession, setPublicSessionCookie: jest.fn() }))
jest.unstable_mockModule('../lib/apiHelpers.mjs', () => ({ applyRateLimiter: async () => {} }))
const { issuePin } = await import('../lib/loginPin.mjs')
const { default: handler } = await import('../pages/api/public/verify-pin.js')

const verify = async (pin) => {
  const res = { setHeader() {}, status(code) { this.code = code; return this }, json(body) { this.body = body; return this } }
  await handler({ method: 'POST', headers: {}, body: { email: user.email, pin } }, res)
  return res
}
const issue = async (createdAt) => {
  const { pin } = await issuePin({ userId: user.id, email: user.email, userType: 'public' })
  if (createdAt) pins.at(-1).createdAt = createdAt
  return pin
}

beforeEach(() => { pins.length = 0; createPublicSession.mockClear() })

test('the e-mailed PIN signs the user in, once', async () => {
  const pin = await issue()
  expect((await verify(pin)).code).toBe(200)
  expect(createPublicSession).toHaveBeenCalledWith('user-uuid', expect.anything())
  expect((await verify(pin)).code).toBe(401)
})

test('a wrong PIN is refused and creates no session', async () => {
  const pin = await issue()
  expect((await verify(pin === '111111' ? '222222' : '111111')).body.error).toBe('Incorrect PIN')
  expect(createPublicSession).not.toHaveBeenCalled()
})

test('after a new PIN is sent, the newest one counts', async () => {
  await issue('2026-01-01T00:00:00.000Z')
  pins[0].pin = '111111'
  const newest = await issue('2026-01-01T00:01:00.000Z')
  expect((await verify(newest)).code).toBe(200)
})
