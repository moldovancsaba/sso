import { jest } from '@jest/globals'
import callback from '../pages/api/oauth/sovereigncode-callback.js'

function run(query, method = 'GET') {
  const res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), end: jest.fn() }
  callback({ method, query }, res)
  return res
}
const state = 'a'.repeat(43)
test('returns only state and code to the fixed desktop listener', () => {
  const res = run({ state, code: 'a+b', redirect_uri: 'https://example.org/', extra: 'ignored' })
  expect(res.setHeader).toHaveBeenCalledWith('Location', 'http://127.0.0.1:48239/callback?state=' + state + '&code=a%2Bb')
  expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
  expect(res.setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer')
  expect(res.status).toHaveBeenCalledWith(302)
})
test('rejects malformed or repeated state and missing codes', () => {
  for (const query of [{ state }, { state: [state, state], code: 'x' }, { state: 'bad', code: 'x' }]) {
    expect(run(query).status).toHaveBeenCalledWith(400)
  }
  expect(run({}, 'POST').status).toHaveBeenCalledWith(405)
})
