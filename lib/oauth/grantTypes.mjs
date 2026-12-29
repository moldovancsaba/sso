/**
 * True when client credentials are a client's only grant. Such a client has no browser redirect
 * (RFC 6749 s4.4), so it needs no redirect URI. Browser-safe: the admin form uses it too.
 */
export function isMachineOnly(grantTypes) {
  return Array.isArray(grantTypes) && grantTypes.length === 1 && grantTypes[0] === 'client_credentials'
}
