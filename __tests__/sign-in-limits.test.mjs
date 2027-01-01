import { loginRateLimiter, linkRateLimiter } from '../lib/middleware/rateLimit.mjs'
import { authorizeUrlFrom, withContinuation } from '../lib/oauthContinuation.mjs'

// express-rate-limit counts a request as failed when its response finishes, so the response here
// has to tell it when that happens.
function attempt(limiter, { ip, email, url = '/api/public/login', status }) {
  return new Promise((resolve, reject) => {
    const listeners = {}
    const req = { method: 'POST', url, headers: { 'x-forwarded-for': ip }, ip, socket: {}, body: { email }, app: { get: () => false } }
    const res = {
      statusCode: 200, headersSent: false, writableEnded: false, headers: {},
      setHeader(k, v) { this.headers[k] = v; return this }, getHeader(k) { return this.headers[k] },
      on(name, fn) { (listeners[name] ||= []).push(fn); return this }, once(name, fn) { return this.on(name, fn) },
      status(code) { this.statusCode = code; return this },
      json(body) { this.body = body; this.writableEnded = true; resolve(this); return this },
      send(body) { return this.json(body) },
    }
    Promise.resolve(limiter(req, res, async (err) => {
      if (err) return reject(err)
      res.statusCode = status
      res.writableEnded = true
      for (const fn of listeners.finish || []) await fn()
      resolve(res)
    })).catch(reject)
  })
}

test('successful sign-ins do not count; five wrong passwords close one account for this address', async () => {
  const me = { ip: '203.0.113.7', email: 'ann@example.test' }
  for (let i = 0; i < 12; i++) expect((await attempt(loginRateLimiter, { ...me, status: 200 })).statusCode).toBe(200)
  for (let i = 0; i < 5; i++) expect((await attempt(loginRateLimiter, { ...me, status: 401 })).statusCode).toBe(401)
  const closed = await attempt(loginRateLimiter, { ...me, email: ' ANN@example.test', status: 200 })
  expect(closed.statusCode).toBe(429)
  expect(closed.body.message).toBe('Too many tries. Please try again in 15 minutes.')
  expect((await attempt(loginRateLimiter, { ...me, email: 'bob@example.test', status: 200 })).statusCode).toBe(200)
})

test('each route has its own counter', async () => {
  const from = { ip: '203.0.113.8', status: 200 }
  let last
  for (let i = 0; i < 31; i++) last = await attempt(linkRateLimiter, { ...from, url: `/api/public/magic-login?t=${i}` })
  expect(last.statusCode).toBe(429)
  expect((await attempt(linkRateLimiter, { ...from, url: '/api/public/reset-password' })).statusCode).toBe(200)
})

test('going back to the app drops the request to sign in again, so it cannot loop', () => {
  const query = new URLSearchParams({ client_id: 'app', prompt: 'login', state: 's1', redirect_uri: 'https://app.test/cb' })
  const back = new URL(authorizeUrlFrom(Buffer.from(JSON.stringify(Object.fromEntries(query))).toString('base64')), 'https://sso.test')
  expect(back.pathname).toBe('/api/oauth/authorize')
  expect(back.searchParams.get('client_id')).toBe('app')
  expect(back.searchParams.get('state')).toBe('s1')
  expect(back.searchParams.has('prompt')).toBe(false)
  expect(authorizeUrlFrom('not base64 json')).toBeNull()
  expect(withContinuation('/register', { oauthRequest: 'a+b' })).toBe('/register?oauth_request=a%2Bb')
})
