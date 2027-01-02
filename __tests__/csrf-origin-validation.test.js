import { validateRequestOrigin } from '../lib/middleware/csrf.mjs'

const ORIGINAL_ENV = { ...process.env }

function req(overrides = {}) {
  return {
    method: 'POST',
    headers: {},
    ...overrides,
  }
}

describe('validateRequestOrigin', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'production'
    process.env.SSO_ALLOWED_ORIGINS = 'https://sso.doneisbetter.com,https://doneisbetter.com,https://cardmass.doneisbetter.com'
    process.env.SSO_BASE_URL = 'https://sso.doneisbetter.com'
    delete process.env.SSO_CSRF_POLICY
    delete process.env.SSO_CSRF_EXTRA_ORIGINS
    delete process.env.SSO_ADMIN_DEV_BYPASS
    delete process.env.ADMIN_DEV_BYPASS
  })

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
  })

  test('allows safe methods regardless of origin', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const result = validateRequestOrigin(req({ method, headers: { origin: 'https://attacker.example.com' } }))
      expect(result.valid).toBe(true)
    }
  })

  test('allows a mutating request from this service itself', () => {
    const result = validateRequestOrigin(req({ headers: { origin: 'https://sso.doneisbetter.com' } }))
    expect(result.valid).toBe(true)
  })

  test('the CORS list alone does not allow a change; an extra origin does', () => {
    const fromApp = req({ headers: { origin: 'https://cardmass.doneisbetter.com' } })
    expect(validateRequestOrigin(fromApp).valid).toBe(false)
    expect(validateRequestOrigin(fromApp, { acceptCorsOrigins: true }).valid).toBe(true)
    process.env.SSO_CSRF_POLICY = 'enforce'
    expect(validateRequestOrigin(fromApp, { acceptCorsOrigins: true }).valid).toBe(false)
    process.env.SSO_CSRF_EXTRA_ORIGINS = 'not a url, https://cardmass.doneisbetter.com/'
    expect(validateRequestOrigin(fromApp).valid).toBe(true)
    expect(validateRequestOrigin(req({ headers: { origin: 'null' } })).valid).toBe(false)
  })

  // The core CSRF-defense case: a page on an attacker's origin submits a form or fetch()
  // to a mutating endpoint. The victim's cookies ride along automatically, but the browser
  // still stamps the real Origin — which is exactly what this check catches.
  test('rejects a mutating request from an untrusted Origin', () => {
    const result = validateRequestOrigin(req({ headers: { origin: 'https://attacker.example.com' } }))
    expect(result.valid).toBe(false)
    expect(result.reason).toBe('untrusted_origin')
  })

  test('falls back to Referer origin when Origin header is absent', () => {
    const allowed = validateRequestOrigin(
      req({ headers: { referer: 'https://sso.doneisbetter.com/admin/users?tab=1' } })
    )
    expect(allowed.valid).toBe(true)

    const rejected = validateRequestOrigin(
      req({ headers: { referer: 'https://attacker.example.com/evil-form.html' } })
    )
    expect(rejected.valid).toBe(false)
  })

  test('a request with neither Origin nor Referer passes only where a header is not required', () => {
    expect(validateRequestOrigin(req()).valid).toBe(true)
    expect(validateRequestOrigin(req(), { requireHeader: true })).toEqual({ valid: false, reason: 'missing_origin' })
    process.env.SSO_CSRF_POLICY = 'enforce'
    expect(validateRequestOrigin(req()).valid).toBe(false)
  })

  test('respects the ADMIN_DEV_BYPASS escape hatch outside production only', () => {
    process.env.NODE_ENV = 'development'
    process.env.SSO_ADMIN_DEV_BYPASS = 'true'
    const result = validateRequestOrigin(req({ headers: { origin: 'https://attacker.example.com' } }))
    expect(result.valid).toBe(true)
  })

  test('still honours the legacy unprefixed ADMIN_DEV_BYPASS name (fallback)', () => {
    process.env.NODE_ENV = 'development'
    process.env.ADMIN_DEV_BYPASS = 'true'
    const result = validateRequestOrigin(req({ headers: { origin: 'https://attacker.example.com' } }))
    expect(result.valid).toBe(true)
  })

  test('the SSO_-prefixed name wins over the legacy name when both are set', () => {
    process.env.NODE_ENV = 'development'
    process.env.SSO_ADMIN_DEV_BYPASS = 'false'
    process.env.ADMIN_DEV_BYPASS = 'true'
    const result = validateRequestOrigin(req({ headers: { origin: 'https://attacker.example.com' } }))
    expect(result.valid).toBe(false)
  })

  test('ignores ADMIN_DEV_BYPASS in production', () => {
    process.env.NODE_ENV = 'production'
    process.env.SSO_ADMIN_DEV_BYPASS = 'true'
    const result = validateRequestOrigin(req({ headers: { origin: 'https://attacker.example.com' } }))
    expect(result.valid).toBe(false)
  })

  test('allows localhost origins outside production for dev convenience', () => {
    process.env.NODE_ENV = 'development'
    const result = validateRequestOrigin(req({ headers: { origin: 'http://localhost:3000' } }))
    expect(result.valid).toBe(true)
  })

  test('does not give localhost a free pass in production', () => {
    process.env.NODE_ENV = 'production'
    const result = validateRequestOrigin(req({ headers: { origin: 'http://localhost:3000' } }))
    expect(result.valid).toBe(false)
  })
})
