import { jest } from '@jest/globals'

jest.unstable_mockModule('../lib/logger.mjs', () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

const { pingDb, __setMongoClientFactoryForTests, __resetDbForTests } = await import('../lib/db.mjs')

function clientWith(command, connect) {
  const client = {
    connect: jest.fn(connect || (async () => client)),
    close: jest.fn(async () => {}),
    db: jest.fn(() => ({ command })),
  }
  return client
}

beforeEach(() => {
  __resetDbForTests()
  process.env.SSO_MONGODB_URI = 'mongodb://localhost:27017'
})

afterEach(() => {
  __setMongoClientFactoryForTests(null)
  delete process.env.SSO_MONGODB_URI
})

describe('pingDb', () => {
  test('ok on healthy', async () => {
    __setMongoClientFactoryForTests(() => clientWith(jest.fn(async () => ({ ok: 1 }))))
    const result = await pingDb()
    expect(result.ok).toBe(true)
    expect(typeof result.latencyMs).toBe('number')
  })

  test('not ok on timeout', async () => {
    __setMongoClientFactoryForTests(() => clientWith(jest.fn(() => new Promise(() => {}))))
    const result = await pingDb({ timeoutMs: 20 })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ping_timeout')
  })

  test('not ok on connect failure', async () => {
    __setMongoClientFactoryForTests(() => clientWith(jest.fn(), async () => {
      throw Object.assign(new Error('nope'), { name: 'MongoServerSelectionError' })
    }))
    const result = await pingDb()
    expect(result).toMatchObject({ ok: false, error: 'MongoServerSelectionError' })
  })
})
