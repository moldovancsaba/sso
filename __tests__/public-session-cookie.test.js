import { clearPublicSessionCookie, setPublicSessionCookie } from '../lib/publicSessions.mjs'
import { clearAdminSessionCookie, setAdminSessionCookie } from '../lib/auth.mjs'
import { createResponse } from './helpers/fakeDb.mjs'

const originalEnv = process.env
afterEach(() => { process.env = originalEnv })

function cookies(nodeEnv, act) {
  process.env = { ...originalEnv, NODE_ENV: nodeEnv, SSO_COOKIE_DOMAIN: '.doneisbetter.com' }
  const res = createResponse()
  act(res)
  return res.headers['Set-Cookie']
}

describe.each([
  ['public-session', (res) => setPublicSessionCookie(res, 'token'), clearPublicSessionCookie],
  ['admin-session', (res) => setAdminSessionCookie(res, 'token'), clearAdminSessionCookie],
])('%s cookie', (name, set, clear) => {
  test('over HTTPS it belongs to this host only, and the old one goes', () => {
    const [cookie, ...old] = cookies('production', set)
    expect(cookie).toMatch(new RegExp(`^__Host-${name}=token; Max-Age=\\d+; Path=/; HttpOnly; SameSite=Lax; Secure$`))
    expect(old).toEqual([
      `${name}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None; Domain=.doneisbetter.com`,
      `${name}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None`,
    ])
  })

  test('signing out clears the new and the old one', () => {
    const cleared = cookies('production', clear)
    expect(cleared[0]).toContain(`__Host-${name}=; Max-Age=0; Path=/`)
    expect(cleared[1]).toContain(`${name}=; Max-Age=0`)
    expect(cleared[1]).toContain('Domain=.doneisbetter.com')
  })

  test('local development without HTTPS keeps a plain cookie', () => {
    const [cookie, ...others] = cookies('development', set)
    expect(cookie).toMatch(new RegExp(`^${name}=token; Max-Age=\\d+; Path=/; HttpOnly; SameSite=Lax$`))
    expect(others).toEqual([])
    expect(cookies('development', clear)[0]).toContain(`${name}=; Max-Age=0`)
  })
})

test('other cookies on the response stay, and a clear replaces an earlier set', () => {
  const sent = cookies('production', (res) => {
    res.setHeader('Set-Cookie', 'csrf-token=; Path=/')
    setPublicSessionCookie(res, 'token')
    clearPublicSessionCookie(res)
  })
  expect(sent[0]).toBe('csrf-token=; Path=/')
  expect(sent.join()).not.toContain('=token')
})
