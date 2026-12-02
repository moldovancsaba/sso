import { jest } from '@jest/globals'
import { FakeDb } from './helpers/fakeDb.mjs'

let fakeDb = new FakeDb()
let dbFails = false
jest.unstable_mockModule('../lib/db.mjs', () => ({ getDb: async () => { if (dbFails) throw new Error('down'); return fakeDb } }))
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
jest.unstable_mockModule('../lib/logger.mjs', () => ({ default: logger }))

const { checkSyntax, evaluateRedirect, evaluateLogoutRedirect, legacyPageRule, validatePostLogoutRedirectUris, __resetRedirectPolicyCacheForTests } = await import('../lib/redirectPolicy.mjs')

const ORIGINAL_ENV = { ...process.env }
const BASE = 'https://sso.example.test'

beforeEach(async () => {
  process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production', SSO_BASE_URL: BASE }
  delete process.env.SSO_REDIRECT_POLICY
  fakeDb = new FakeDb()
  dbFails = false
  __resetRedirectPolicyCacheForTests()
  jest.clearAllMocks()
  await fakeDb.collection('oauthClients').insertOne({ client_id: 'cam', status: 'active', redirect_uris: ['https://camera.example.test/api/auth/callback'], post_logout_redirect_uris: ['https://camera.example.test/bye'] })
  await fakeDb.collection('oauthClients').insertOne({ client_id: 'old', status: 'suspended', redirect_uris: ['https://suspended.example.test/cb'] })
})

afterAll(() => { process.env = ORIGINAL_ENV })

describe('syntax rules (always enforced)', () => {
  test.each([
    ['javascript:alert(1)', 'bad_scheme'],
    ['javascript://localhost/%0aalert(1)', 'bad_chars'],
    ['JaVaScRiPt://sso.example.test/x', 'bad_scheme'],
    ['data:text/html,<script>1</script>', 'bad_scheme'],
    ['vbscript:msgbox(1)', 'bad_scheme'],
    ['http://camera.example.test/x', 'bad_scheme'],
    ['http://localhost:3000/x', 'bad_scheme'],
    ['/\\evil.com', 'bad_chars'],
    ['/%5cevil.com', 'bad_chars'],
    ['https://ok.example.test/\nx', 'bad_chars'],
    ['https://user:pw@camera.example.test/', 'bad_chars'],
    ['', 'invalid_url'],
    ['x'.repeat(2049), 'invalid_url'],
  ])('%s -> %s', (raw, reason) => {
    expect(checkSyntax(raw, BASE)).toBe(reason)
  })

  test('http to localhost is allowed outside production only', () => {
    expect(typeof checkSyntax('http://localhost:3000/x', BASE, { NODE_ENV: 'development' })).toBe('object')
  })

  test('relative paths resolve against the sso base', () => {
    expect(checkSyntax('/account', BASE).url.href).toBe(`${BASE}/account`)
    expect(checkSyntax('//evil.example/x', BASE).url.origin).toBe('https://evil.example')
  })
})

describe('evaluateRedirect', () => {
  test('same origin and registered origins are allowed', async () => {
    await expect(evaluateRedirect('/account')).resolves.toMatchObject({ allowed: true, target: `${BASE}/account` })
    await expect(evaluateRedirect('https://camera.example.test/after')).resolves.toMatchObject({ allowed: true })
  })

  test('log mode: an unregistered origin passes only under the legacy rule, and is logged', async () => {
    const legacy = (url) => url.hostname.endsWith('.doneisbetter.com')
    await expect(evaluateRedirect('https://app.doneisbetter.com/x', { legacyAllowed: legacy })).resolves.toMatchObject({ allowed: true, enforced: false })
    expect(logger.warn).toHaveBeenCalledWith('redirect would block', expect.objectContaining({ event: 'sso_redirect_would_block', origin: 'https://app.doneisbetter.com' }))
    await expect(evaluateRedirect('https://evil.example/x', { legacyAllowed: legacy })).resolves.toMatchObject({ allowed: false, target: '/account', reason: 'not_registered' })
  })

  test('enforce mode refuses an unregistered origin even under the legacy rule', async () => {
    process.env.SSO_REDIRECT_POLICY = 'enforce'
    await expect(evaluateRedirect('https://app.doneisbetter.com/x', { legacyAllowed: () => true })).resolves.toMatchObject({ allowed: false, reason: 'not_registered' })
  })

  test('a suspended client does not count', async () => {
    await expect(evaluateRedirect('https://suspended.example.test/cb')).resolves.toMatchObject({ allowed: false })
  })

  test('DB error fails closed', async () => {
    dbFails = true
    await expect(evaluateRedirect('https://camera.example.test/after', { legacyAllowed: () => true })).resolves.toMatchObject({ allowed: false, reason: 'policy_error' })
    expect(logger.error).toHaveBeenCalledWith('redirect policy error', expect.objectContaining({ event: 'sso_redirect_policy_error' }))
  })

  test('logs carry the origin only, never the path or query', async () => {
    await evaluateRedirect('https://evil.example/path?token=secret123')
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('secret123')
  })

  test('the legacy page rule matches doneisbetter.com only in production', () => {
    expect(legacyPageRule(new URL('https://x.doneisbetter.com'))).toBe(true)
    expect(legacyPageRule(new URL('http://localhost:1'))).toBe(false)
  })
})

describe('evaluateLogoutRedirect', () => {
  test('missing or unknown client: unregistered origin -> /', async () => {
    await expect(evaluateLogoutRedirect('https://example.org', null)).resolves.toMatchObject({ allowed: false, target: '/' })
    await expect(evaluateLogoutRedirect('https://example.org', 'nope')).resolves.toMatchObject({ allowed: false, target: '/' })
  })

  test('exact match for the named client', async () => {
    await expect(evaluateLogoutRedirect('https://camera.example.test/bye', 'cam')).resolves.toMatchObject({ allowed: true, enforced: true })
  })

  test('same origin, not exact: log mode follows and logs, enforce refuses', async () => {
    await expect(evaluateLogoutRedirect('https://camera.example.test/other', 'cam')).resolves.toMatchObject({ allowed: true, enforced: false })
    process.env.SSO_REDIRECT_POLICY = 'enforce'
    __resetRedirectPolicyCacheForTests()
    await expect(evaluateLogoutRedirect('https://camera.example.test/other', 'cam')).resolves.toMatchObject({ allowed: false, target: '/' })
  })

  test('javascript: is refused', async () => {
    await expect(evaluateLogoutRedirect('javascript:alert(1)', 'cam')).resolves.toMatchObject({ allowed: false, target: '/' })
  })
})

describe('validatePostLogoutRedirectUris', () => {
  test('https only in production', () => {
    expect(() => validatePostLogoutRedirectUris(['http://a.example/x'], { NODE_ENV: 'production' })).toThrow(/HTTPS/)
    expect(validatePostLogoutRedirectUris(['https://a.example/x'], { NODE_ENV: 'production' })).toEqual(['https://a.example/x'])
    expect(() => validatePostLogoutRedirectUris('https://a.example', {})).toThrow(/array/)
  })
})
