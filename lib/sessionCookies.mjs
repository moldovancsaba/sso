// WHAT: The one writer and the one reader of the session cookies.
// WHY: A session belongs to this service only. Other apps sign people in through OAuth and keep
//      their own session, so the cookie is sent to this host and to no other.

// Over HTTPS the browser itself refuses a `__Host-` cookie that is not host-only and secure.
const HOST_PREFIX = '__Host-'

function usesSecureCookies() {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1'
}

function readCookie(req, name) {
  for (const part of (req.headers?.cookie || '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) return value.join('=')
  }
  return undefined
}

// WHAT: Adds cookies to the response, keeping cookies with another name that are already on it.
function addCookies(res, name, cookies) {
  const names = [`${name}=`, `${HOST_PREFIX}${name}=`]
  const others = [res.getHeader?.('Set-Cookie') ?? []].flat().filter((cookie) => !names.some((n) => cookie.startsWith(n)))
  res.setHeader('Set-Cookie', [...others, ...cookies])
}

// WHAT: Deletes the cookie that releases up to 5.54.0 set for all subdomains.
function deleteOldCookie(name) {
  const old = `${name}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None`
  return [`${old}; Domain=${process.env.SSO_COOKIE_DOMAIN || '.doneisbetter.com'}`, old]
}

/**
 * WHAT: The session cookie of a request. `isOld` is true when only the former cookie was sent.
 * WHY: People who signed in before the change stay signed in; the old cookie is exchanged on first
 *      use. Every old session has ended 30 days after the release, and then the old name can go.
 */
export function readSessionCookie(req, name) {
  const current = usesSecureCookies() ? readCookie(req, HOST_PREFIX + name) : undefined
  if (current) return { value: current, isOld: false }
  const value = readCookie(req, name)
  return { value, isOld: Boolean(value) && usesSecureCookies() }
}

export function setSessionCookie(res, name, value, maxAgeSeconds) {
  const attributes = `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}; Path=/; HttpOnly; SameSite=Lax`
  addCookies(res, name, usesSecureCookies()
    ? [`${HOST_PREFIX}${name}=${value}; ${attributes}; Secure`, ...deleteOldCookie(name)]
    : [`${name}=${value}; ${attributes}`])
}

export function clearSessionCookie(res, name) {
  setSessionCookie(res, name, '', 0)
}
