/**
 * middleware.js - Next.js Edge Middleware
 * 
 * WHAT: Global middleware that runs on every request
 * WHY: Apply security headers to all routes (pages and API)
 * HOW: Next.js middleware runs at the Edge before request reaches routes
 * 
 * Note: This file must be at the root level (same as pages/) to work
 */

import { NextResponse } from 'next/server'
import { getSecurityHeaders, getNonceContentSecurityPolicy } from './lib/securityHeaders.mjs'

// WHAT: 128-bit nonce per request for the nonce CSP (security-embargo issue 2).
function createNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

// WHAT: SSO_CSP_POLICY (`log` | `enforce`) switches the nonce CSP on its own. Without it the CSP
//       follows SSO_REDIRECT_POLICY.
export function isNonceCspEnforced(env = process.env) {
  return String(env.SSO_CSP_POLICY || env.SSO_REDIRECT_POLICY || '').trim().toLowerCase() === 'enforce'
}

/**
 * middleware
 * 
 * WHAT: Next.js middleware function that runs on every request
 * WHY: Centralized place to apply security headers to all responses
 * HOW: Clone response, add security headers, return modified response
 * 
 * @param {Request} request - Next.js request object
 * @returns {NextResponse} Modified response with security headers
 */
export function middleware(request) {
  // WHAT: The nonce travels to pages/_document.js as a request header.
  const nonce = createNonce()
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)

  // Create response (continue to next middleware/route)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  
  // Get security headers
  const securityHeaders = getSecurityHeaders()

  // WHAT: Log mode: the existing policy stays enforced and the nonce policy is Report-Only.
  //       Enforce mode: the nonce policy replaces it.
  const nonceCsp = getNonceContentSecurityPolicy(nonce)
  if (isNonceCspEnforced()) {
    securityHeaders['Content-Security-Policy'] = nonceCsp
  } else {
    securityHeaders['Content-Security-Policy-Report-Only'] = nonceCsp
  }
  
  // Apply each security header to the response
  Object.entries(securityHeaders).forEach(([key, value]) => {
    response.headers.set(key, value)
  })
  
  return response
}

/**
 * config
 * 
 * WHAT: Middleware configuration - defines which paths this middleware applies to
 * WHY: Control where security headers are applied
 * HOW: Use matcher patterns to include/exclude paths
 * 
 * Matcher patterns:
 * - Apply to all routes except static files and images
 * - Exclude _next (Next.js internals), favicon, other static assets
 */
export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico (favicon)
     * - Static files in /public
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$).*)',
  ],
}
