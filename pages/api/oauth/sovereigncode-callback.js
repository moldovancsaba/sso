// Fixed browser handoff for a registered public desktop client. The Mac owns the PKCE verifier.
export default function sovereignCodeCallback(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  const { state, code, error } = req.query
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state) ||
      (error === undefined && (typeof code !== 'string' || !code || code.length > 4096))) {
    return res.status(400).end('Start sign-in from SovereignCode on this Mac.')
  }
  const destination = new URL('http://127.0.0.1:48239/callback')
  destination.searchParams.set('state', state)
  if (error === undefined) destination.searchParams.set('code', code)
  else destination.searchParams.set('error', 'access_denied')
  res.setHeader('Location', destination.href)
  return res.status(302).end()
}
