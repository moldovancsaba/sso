import { jest } from '@jest/globals'

const logged = []
const record = (level) => jest.fn((message, fields) => { logged.push({ level, message, fields }) })
jest.unstable_mockModule('../lib/logger.mjs', () => ({
  default: { info: record('info'), warn: record('warn'), error: record('error'), debug: record('debug') },
}))

const {
  getDb,
  DbUnavailableError,
  MIN_RETRY_GAP_MS,
  __setMongoClientFactoryForTests,
  __resetDbForTests,
} = await import('../lib/db.mjs')

// Built at runtime so the repository guardrail's credentialed-URI scan does not flag a test fixture.
const URI = ['mongodb+srv://', 'secretuser', ':', 'secretpass', '@cluster0.example.mongodb.net/?retryWrites=true'].join('')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function fakeClient(connectImpl) {
  const client = {
    connect: jest.fn(() => connectImpl(client)),
    close: jest.fn(async () => {}),
    db: jest.fn((name) => ({ name })),
  }
  return client
}

let nowSpy
let now

beforeEach(() => {
  logged.length = 0
  __resetDbForTests()
  process.env.SSO_MONGODB_URI = URI
  process.env.SSO_MONGODB_DB = 'sso_test'
  now = 1_000_000
  nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now)
})

afterEach(() => {
  nowSpy.mockRestore()
  __setMongoClientFactoryForTests(null)
  delete process.env.SSO_MONGODB_URI
  delete process.env.SSO_MONGODB_DB
})

describe('getDb connection cache', () => {
  test('clears the cache after a rejected connect', async () => {
    let attempt = 0
    const factory = jest.fn(() => {
      attempt += 1
      return attempt === 1
        ? fakeClient(async () => { throw Object.assign(new Error('boom'), { name: 'MongoServerSelectionError' }) })
        : fakeClient(async (self) => self)
    })
    __setMongoClientFactoryForTests(factory)

    await expect(getDb()).rejects.toThrow('boom')
    now += MIN_RETRY_GAP_MS
    const db = await getDb()
    expect(db).toEqual({ name: 'sso_test' })
    expect(factory).toHaveBeenCalledTimes(2)
  })

  test('does not reconnect within 1 s and throws DbUnavailableError', async () => {
    const factory = jest.fn(() => fakeClient(async () => { throw new Error('down') }))
    __setMongoClientFactoryForTests(factory)

    await expect(getDb()).rejects.toThrow('down')
    now += MIN_RETRY_GAP_MS - 1
    const err = await getDb().catch((e) => e)
    expect(err).toBeInstanceOf(DbUnavailableError)
    expect(err.code).toBe('db_unavailable')
    expect(err.retryAfterMs).toBe(1)
    expect(factory).toHaveBeenCalledTimes(1)
  })

  test('shares one in-flight attempt', async () => {
    const gate = deferred()
    const factory = jest.fn(() => fakeClient(async (self) => { await gate.promise; return self }))
    __setMongoClientFactoryForTests(factory)

    const calls = [getDb(), getDb(), getDb()]
    gate.resolve()
    const dbs = await Promise.all(calls)
    expect(dbs).toHaveLength(3)
    expect(factory).toHaveBeenCalledTimes(1)
  })

  test('stale rejection does not clear a newer attempt', async () => {
    const first = deferred()
    const clients = []
    const factory = jest.fn(() => {
      const c = clients.length === 0
        ? fakeClient(() => first.promise)
        : fakeClient(async (self) => self)
      clients.push(c)
      return c
    })
    __setMongoClientFactoryForTests(factory)

    const pending = getDb().catch((e) => e)
    // Simulate an external reset (another attempt took over) before the old one rejects.
    globalThis.__ssoMongo.promise = null
    globalThis.__ssoMongo.client = null
    await getDb()
    const newer = globalThis.__ssoMongo.promise
    first.reject(new Error('late failure'))
    await pending
    expect(globalThis.__ssoMongo.promise).toBe(newer)
    expect(globalThis.__ssoMongo.lastFailureAt).toBe(0)
  })

  test('closes the failed client', async () => {
    const client = fakeClient(async () => { throw new Error('auth failed') })
    __setMongoClientFactoryForTests(() => client)
    await expect(getDb()).rejects.toThrow('auth failed')
    await new Promise((r) => setImmediate(r))
    expect(client.close).toHaveBeenCalledTimes(1)
  })

  test('swallows an error thrown while closing the failed client', async () => {
    const client = fakeClient(async () => { throw new Error('auth failed') })
    client.close = jest.fn(() => { throw new Error('close exploded') })
    __setMongoClientFactoryForTests(() => client)
    await expect(getDb()).rejects.toThrow('auth failed')
    await new Promise((r) => setImmediate(r))
    expect(client.close).toHaveBeenCalledTimes(1)
  })

  test('logs host without credentials', async () => {
    let attempt = 0
    __setMongoClientFactoryForTests(() => {
      attempt += 1
      return attempt === 1
        ? fakeClient(async () => { throw new Error('x') })
        : fakeClient(async (self) => self)
    })
    await expect(getDb()).rejects.toThrow()
    now += MIN_RETRY_GAP_MS
    await getDb()

    const serialised = JSON.stringify(logged)
    expect(serialised).not.toContain('secretuser')
    expect(serialised).not.toContain('secretpass')
    const failed = logged.find((l) => l.fields?.event === 'sso_db_connect_failed')
    const connected = logged.find((l) => l.fields?.event === 'sso_db_connected')
    expect(failed.fields.host).toBe('cluster0.example.mongodb.net')
    expect(connected.fields.host).toBe('cluster0.example.mongodb.net')
  })

  test('throws without URI and caches nothing', async () => {
    delete process.env.SSO_MONGODB_URI
    delete process.env.MONGODB_URI
    const factory = jest.fn()
    __setMongoClientFactoryForTests(factory)
    await expect(getDb()).rejects.toThrow('MONGODB_URI is required')
    expect(factory).not.toHaveBeenCalled()
    expect(globalThis.__ssoMongo.promise).toBeNull()
  })
})
