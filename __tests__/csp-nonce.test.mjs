import { NextRequest } from 'next/server'
import { middleware } from '../middleware.js'
import { getNonceContentSecurityPolicy } from '../lib/securityHeaders.mjs'

const ORIGINAL_ENV = { ...process.env }
afterEach(() => { process.env = { ...ORIGINAL_ENV } })

function run() {
  return middleware(new NextRequest('https://sso.example.test/login'))
}

describe('nonce CSP', () => {
  test('log mode: nonce policy is Report-Only, the existing policy stays enforced', () => {
    delete process.env.SSO_REDIRECT_POLICY
    delete process.env.SSO_CSP_POLICY
    const res = run()
    const ro = res.headers.get('content-security-policy-report-only')
    expect(ro).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{24}' 'strict-dynamic'/)
    expect(ro).toContain('report-uri /api/csp-report')
    expect(res.headers.get('content-security-policy')).toContain("'unsafe-inline'")
  })

  test('enforce mode: the nonce policy is enforced', () => {
    process.env.SSO_REDIRECT_POLICY = 'enforce'
    const res = run()
    expect(res.headers.get('content-security-policy')).toMatch(/'nonce-/)
    expect(res.headers.get('content-security-policy-report-only')).toBeNull()
  })

  test('the CSP has its own switch, which wins over the redirect policy', () => {
    process.env.SSO_REDIRECT_POLICY = 'enforce'
    process.env.SSO_CSP_POLICY = 'log'
    expect(run().headers.get('content-security-policy-report-only')).toMatch(/'nonce-/)
    process.env.SSO_REDIRECT_POLICY = 'log'
    process.env.SSO_CSP_POLICY = 'enforce'
    expect(run().headers.get('content-security-policy')).toMatch(/'nonce-/)
  })

  test('nonce differs per request', () => {
    const a = run().headers.get('content-security-policy-report-only').match(/'nonce-([^']+)'/)[1]
    const b = run().headers.get('content-security-policy-report-only').match(/'nonce-([^']+)'/)[1]
    expect(a).not.toBe(b)
    expect(Buffer.from(a, 'base64')).toHaveLength(16)
  })

  test('the nonce policy has no unsafe-inline for scripts', () => {
    const csp = getNonceContentSecurityPolicy('abc')
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src'))
    expect(scriptSrc).not.toContain('unsafe-inline')
  })
})
