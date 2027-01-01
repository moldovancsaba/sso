/**
 * lib/middleware/rateLimit.mjs — Rate limiting for authentication endpoints
 * WHAT: Express-rate-limit middleware configurations for various endpoint types.
 * WHY: Prevent brute force attacks, credential stuffing, and API abuse.
 */
import rateLimit from 'express-rate-limit'
import { logRateLimitExceeded } from '../logger.mjs'
import logger from '../logger.mjs'

/**
 * getClientIdentifier
 * WHAT: Extracts client identifier from request (IP, or fallback to user-agent).
 * WHY: Rate limit per-client; handles proxies via X-Forwarded-For.
 */
function getClientIdentifier(req) {
  // Trust X-Forwarded-For if behind proxy (Vercel, Cloudflare, etc.)
  const forwardedFor = req.headers['x-forwarded-for']
  if (forwardedFor) {
    // X-Forwarded-For can be comma-separated; take first IP
    const ips = forwardedFor.split(',').map((ip) => ip.trim())
    return ips[0]
  }
  
  // Fallback to direct connection IP
  return req.socket?.remoteAddress || req.ip || 'unknown'
}

/**
 * createRateLimitHandler
 * WHAT: Custom handler called when rate limit is exceeded.
 * WHY: Log security event and return consistent error response.
 */
function createRateLimitHandler(endpointName) {
  return (req, res) => {
    const identifier = getClientIdentifier(req)
    
    // Log rate limit exceeded event
    logRateLimitExceeded(identifier, endpointName, {
      userAgent: req.headers['user-agent'],
      path: req.path,
    })
    
    const retryAfter = req.rateLimit?.resetTime
      ? Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000))
      : 60
    const minutes = Math.ceil(retryAfter / 60)

    return res.status(429).json({
      error: 'Too many requests',
      message: `Too many tries. Please try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
      retryAfter,
    })
  }
}

// One address trying one account. Many people can share an address (a stadium Wi-Fi), so a wrong
// password of one of them must not stop the others.
function getClientAccountIdentifier(req) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : ''
  return `${getClientIdentifier(req)}|${email}`
}

const loginWindowMs = Number((process.env.SSO_RATE_LIMIT_LOGIN_WINDOW ?? process.env.RATE_LIMIT_LOGIN_WINDOW)) || 15 * 60 * 1000 // 15 minutes
const loginMax = Number((process.env.SSO_RATE_LIMIT_LOGIN_MAX ?? process.env.RATE_LIMIT_LOGIN_MAX)) || 5
// Only an answer 401 (wrong password or code) counts as a try.
const countOnlyWrongAnswers = {
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
}

// Each route has its own counter: asking for a link must not use up the tries for opening it.
const getClientRouteIdentifier = (req) => `${getClientIdentifier(req)}|${(req.url || '').split('?')[0]}`

/**
 * mailRateLimiter
 * WHAT: E-mails with a sign-in or password link.
 * Limits: 3 requests per 15 minutes per IP and account
 */
export const mailRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientAccountIdentifier,
  handler: createRateLimitHandler('mail'),
})

/**
 * linkRateLimiter
 * WHAT: Ceiling per address for asking for a link and for opening one.
 * Limits: 30 requests per 15 minutes per IP and route
 */
export const linkRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: getClientRouteIdentifier,
  handler: createRateLimitHandler('link'),
})

/**
 * registerRateLimiter
 * WHAT: Limits new accounts per address. Every request counts.
 * Limits: 5 per 15 minutes per IP
 */
export const registerRateLimiter = rateLimit({
  windowMs: loginWindowMs,
  max: loginMax,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('register'),
})

/**
 * pinRateLimiter
 * WHAT: Wrong login codes per address and account.
 * WHY: A code itself allows 3 attempts; this is the second line. It has its own counter, so a
 *      magic link or a password reset before does not stop someone who has the right code.
 * Limits: 15 wrong codes per 15 minutes per IP and account
 */
export const pinRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientAccountIdentifier,
  handler: createRateLimitHandler('pin'),
  ...countOnlyWrongAnswers,
})

/**
 * loginAddressRateLimiter
 * WHAT: Wrong passwords per address over all accounts.
 * WHY: loginRateLimiter counts each account apart; this stops one address trying many accounts.
 * Limits: 6 times the login limit (30) per 15 minutes per IP
 */
export const loginAddressRateLimiter = rateLimit({
  windowMs: loginWindowMs,
  max: loginMax * 6,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('login-address'),
  ...countOnlyWrongAnswers,
})

/**
 * loginRateLimiter
 * WHAT: Strict rate limiting for login endpoint.
 * WHY: Prevent brute force password/token attacks.
 * 
 * Limits: 5 wrong passwords per 15 minutes per IP and account
 */
export const loginRateLimiter = rateLimit({
  windowMs: loginWindowMs,
  max: loginMax,
  standardHeaders: true, // Return rate limit info in `RateLimit-*` headers
  legacyHeaders: false, // Disable `X-RateLimit-*` headers
  keyGenerator: getClientAccountIdentifier,
  handler: createRateLimitHandler('login'),
  ...countOnlyWrongAnswers,
  // Skip rate limiting in development with dev bypass enabled
  skip: (req) => {
    return process.env.NODE_ENV !== 'production' && (process.env.SSO_ADMIN_DEV_BYPASS ?? process.env.ADMIN_DEV_BYPASS) === 'true'
  },
})

/**
 * apiRateLimiter
 * WHAT: General rate limiting for API endpoints.
 * WHY: Prevent API abuse and DoS attacks.
 * 
 * Limits: 100 requests per 15 minutes per IP
 */
export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('api'),
})

/**
 * Meta deletion callback/status traffic can arrive in bursts from shared provider
 * IPs. Share a higher dedicated ceiling and never log provider subjects or client
 * addresses from these routes.
 */
export const metaDeletionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.SSO_RATE_LIMIT_META_DELETION_MAX) || 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: (_req, res) => {
    logger.warn('Meta deletion endpoint rate limited', { event: 'meta_deletion_endpoint_rate_limited' })
    return res.status(429).json({ error: 'rate_limited', retryAfter: 900 })
  },
})

/**
 * strictRateLimiter
 * WHAT: Very strict rate limiting for sensitive operations.
 * WHY: Protect password resets, magic links, admin operations.
 * 
 * Limits: 3 attempts per 15 minutes per IP and route
 */
export const strictRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3, // 3 attempts
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientRouteIdentifier,
  handler: createRateLimitHandler('strict'),
})

/**
 * validateRateLimiter
 * WHAT: Moderate rate limiting for validation endpoints.
 * WHY: Allow frequent session validation but prevent abuse.
 * 
 * Limits: 60 requests per minute per IP
 */
export const validateRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 60, // 60 requests
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('validate'),
})

/**
 * adminLoginRateLimiter
 * WHAT: Extra strict rate limiting for admin login endpoint.
 * WHY: Admin access is more sensitive - requires stricter protection.
 * 
 * Limits: 3 attempts per 15 minutes per IP (stricter than public login)
 */
export const adminLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3, // 3 attempts (vs 5 for public login)
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('admin-login'),
  // Skip rate limiting in development with dev bypass enabled
  skip: (req) => {
    return process.env.NODE_ENV !== 'production' && (process.env.SSO_ADMIN_DEV_BYPASS ?? process.env.ADMIN_DEV_BYPASS) === 'true'
  },
})

/**
 * adminMutationRateLimiter
 * WHAT: Rate limiting for admin mutation operations (create/update/delete).
 * WHY: Prevent rapid-fire admin operations that could be abusive or accidental.
 * 
 * Limits: 20 requests per minute per IP
 */
export const adminMutationRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // 20 mutations per minute
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('admin-mutation'),
})

/**
 * adminQueryRateLimiter
 * WHAT: Rate limiting for admin read operations (list/get).
 * WHY: Allow reasonable query frequency but prevent scraping/abuse.
 * 
 * Limits: 100 requests per minute per IP
 */
export const adminQueryRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100, // 100 queries per minute
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIdentifier,
  handler: createRateLimitHandler('admin-query'),
})
