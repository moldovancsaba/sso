/**
 * lib/db.mjs — MongoDB connection singleton for SSO
 * WHAT: Centralized DB singleton for all API routes.
 * WHY: Prevents connection storms and aligns with Next.js Pages Router runtime.
 *
 * IMPORTANT: Do NOT instantiate MongoClient at import-time without a URI.
 * Doing so with an empty string causes an import-time throw in serverless
 * environments (resulting in an "Empty reply from server"). We lazily
 * create the client only when getDb() is actually called and a valid
 * MONGODB_URI is present.
 *
 * Self-healing cache (issue 173):
 * WHAT: A rejected connect clears the cache, so the next call tries again, at most
 *       once per second per instance. Concurrent callers share one in-flight attempt.
 * WHY: The cache used to memoise the connect promise forever. One failed connect (an
 *      Atlas blip, a DNS hiccup, a rotated password) left the warm function answering
 *      500 on every login, consent and token call until Vercel recycled it.
 */
import { MongoClient } from 'mongodb'
import logger from './logger.mjs'

// WHAT: Minimum gap between a failed connect and the next attempt on one instance.
// WHY: Without it, every request during an outage starts its own 5 s connect attempt,
//      which turns a short Atlas incident into a connection storm.
export const MIN_RETRY_GAP_MS = 1000

// WHAT: Sample the fast-fail warning 1 in 20 so an outage does not flood the logs.
const FASTFAIL_LOG_SAMPLE = 20

const defaultFactory = (uri, opts) => new MongoClient(uri, opts)
let clientFactory = defaultFactory
let fastFailCount = 0

/**
 * DbUnavailableError
 * WHAT: Thrown when a connect failed less than MIN_RETRY_GAP_MS ago.
 * WHY: Lets a route (or the later health endpoint) answer 503 with Retry-After instead of
 *      starting another doomed connect attempt.
 */
export class DbUnavailableError extends Error {
  constructor(retryAfterMs) {
    super('Database temporarily unavailable')
    this.name = 'DbUnavailableError'
    this.code = 'db_unavailable'
    this.retryAfterMs = Math.max(0, Math.ceil(retryAfterMs))
  }
}

function state() {
  if (!globalThis.__ssoMongo) {
    globalThis.__ssoMongo = { promise: null, client: null, lastFailureAt: 0 }
  }
  return globalThis.__ssoMongo
}

function timeoutsFromEnv() {
  return {
    // Time (ms) to discover a suitable server before failing
    serverSelectionTimeoutMS: Number((process.env.SSO_MONGO_SERVER_SELECTION_TIMEOUT_MS ?? process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS) || 5000),
    // Time (ms) to establish the initial connection
    connectTimeoutMS: Number((process.env.SSO_MONGO_CONNECT_TIMEOUT_MS ?? process.env.MONGO_CONNECT_TIMEOUT_MS) || 5000),
    // Time (ms) for idle socket before timing out
    socketTimeoutMS: Number((process.env.SSO_MONGO_SOCKET_TIMEOUT_MS ?? process.env.MONGO_SOCKET_TIMEOUT_MS) || 5000),
  }
}

/**
 * hostOf
 * WHAT: The host part of a MongoDB URI, never the user info.
 * WHY: Connect logs must name the target without leaking credentials.
 */
export function hostOf(uri) {
  try {
    const parsed = new URL(String(uri).replace(/^mongodb(\+srv)?:/i, 'http:'))
    return parsed.hostname || 'unknown'
  } catch {
    return 'unknown'
  }
}

export async function getDb() {
  // Read envs at call time to support serverless environments and reuses
  const uri = (process.env.SSO_MONGODB_URI ?? process.env.MONGODB_URI)
  const dbName = (process.env.SSO_MONGODB_DB ?? process.env.MONGODB_DB) || 'sso'

  if (!uri) {
    // Fail fast with a clear error; callers should catch and translate to 503/500
    throw new Error('MONGODB_URI is required to connect to MongoDB')
  }

  const s = state()
  if (!s.promise) {
    const sinceFailure = Date.now() - s.lastFailureAt
    if (sinceFailure < MIN_RETRY_GAP_MS) {
      const retryAfterMs = MIN_RETRY_GAP_MS - sinceFailure
      fastFailCount += 1
      if (fastFailCount % FASTFAIL_LOG_SAMPLE === 1) {
        logger.warn('db unavailable, fast fail', { event: 'sso_db_unavailable_fastfail', retryAfterMs })
      }
      throw new DbUnavailableError(retryAfterMs)
    }

    const client = clientFactory(uri, timeoutsFromEnv())
    const startedAt = Date.now()
    s.client = client
    s.promise = client.connect().then(
      (connected) => {
        logger.info('db connected', { event: 'sso_db_connected', host: hostOf(uri), ms: Date.now() - startedAt })
        return connected || client
      },
      (err) => {
        // WHAT: Only clear the cache when it still belongs to this attempt.
        // WHY: A stale rejection must never wipe a newer attempt that already started.
        if (s.client === client) {
          s.promise = null
          s.client = null
          s.lastFailureAt = Date.now()
        }
        Promise.resolve()
          .then(() => client.close())
          .catch(() => {})
        logger.error('db connect failed', {
          event: 'sso_db_connect_failed',
          host: hostOf(uri),
          errorName: err?.name || 'Error',
          ms: Date.now() - startedAt,
        })
        throw err
      }
    )
  }

  const client = await s.promise
  return client.db(dbName)
}

function rejectAfter(ms) {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('ping timed out')
      err.code = 'ping_timeout'
      reject(err)
    }, ms)
    if (typeof timer.unref === 'function') timer.unref()
  })
}

/**
 * pingDb
 * WHAT: A bounded database round trip for a health endpoint.
 * WHY: The health check must answer quickly and never throw, even during an outage.
 */
export async function pingDb({ timeoutMs = 2000 } = {}) {
  const t0 = Date.now()
  try {
    const db = await Promise.race([getDb(), rejectAfter(timeoutMs)])
    await Promise.race([db.command({ ping: 1 }), rejectAfter(Math.max(1, timeoutMs - (Date.now() - t0)))])
    return { ok: true, latencyMs: Date.now() - t0 }
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - t0, error: err?.code || err?.name || 'Error' }
  }
}

// Test seams (not used by routes).
export function __setMongoClientFactoryForTests(factory) {
  clientFactory = typeof factory === 'function' ? factory : defaultFactory
}

export function __resetDbForTests() {
  globalThis.__ssoMongo = { promise: null, client: null, lastFailureAt: 0 }
  fastFailCount = 0
}
