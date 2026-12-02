#!/usr/bin/env node
/**
 * Enable machine-to-machine (client_credentials) access on eligible OAuth clients.
 *
 * WHAT: Surveys every record in `oauthClients`, classifies each as eligible or
 *       ineligible for the client_credentials grant, adds the grant plus the
 *       `manage_permissions` scope to the eligible ones, and strips scopes that are
 *       not defined in lib/oauth/scopes.mjs.
 *
 * WHY:  The client_credentials grant is the only path that issues a token with no user
 *       context, so it is what an agent, daemon or scheduled job must use - the
 *       interactive authorization_code flow needs a browser and a human. Registration
 *       drifted from the scripts over time, so this reconciles the live records.
 *
 * SAFETY: Runs through the write guard (scripts/lib/writeGuard.mjs): a dry run unless
 *         --apply is passed; --apply shows the target host and database and asks for the
 *         database name, backs up the touched fields, writes field-scoped $set only, and
 *         verifies. (SSO_DRY_RUN=false no longer applies anything; --apply is the only switch.)
 *
 *   SSO_M2M_CLIENTS=name node scripts/enable-m2m-clients.mjs            # preview (default)
 *   SSO_M2M_CLIENTS=name node scripts/enable-m2m-clients.mjs --apply    # apply
 *   SSO_REVOKE_M2M="name-a,name-b" node scripts/enable-m2m-clients.mjs --apply
 *                                                      # strip machine access instead
 *
 * A public client is never given client_credentials. Public clients declare
 * `token_endpoint_auth_method: 'none'` and ship in a browser or mobile bundle, so any
 * secret they hold is not secret. Granting them a secret-bearing grant would hand a
 * usable machine credential to anyone who opens devtools.
 */

import { openWriteGuard, runGuarded, GuardError } from './lib/writeGuard.mjs'
import { isMain, loadLocalEnv } from './lib/scriptCli.mjs'
import { ALL_SCOPE_IDS } from '../lib/oauth/scopes.mjs'
import { classify } from '../lib/oauth/clients.mjs'

// WHAT: Re-exported for backward compatibility - classify() itself now lives in
// lib/oauth/clients.mjs (see the comment there) so lib/'s own client update/registration
// path can enforce the same eligibility rule without importing a script module.
export { classify }

// WHAT: Clients that should be able to act on their own behalf. Naming them is MANDATORY.
// WHY: an empty list used to mean "every eligible confidential client", so a bare run granted
//      the strongest machine scope there is to every confidential client on record. That is how
//      `SSO Admin Dashboard` - a browser admin UI with no machine workflow - acquired a standing
//      credential able to rewrite any user's permissions, which then had to be revoked by hand.
//      Granting is now always a named, deliberate act; a bare run still surveys and still strips
//      dead scopes, but it cannot hand anything out.
const readOnly = () => ((process.env.SSO_M2M_CLIENTS ?? process.env.M2M_CLIENTS) || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// WHAT: Clients to strip machine access from, by name or client_id.
// WHY: A machine credential on a client with no machine workflow is standing attack
//      surface for no benefit - its bearer can write permission records for every user
//      of that client. Revoking removes the client_credentials grant and the
//      manage_permissions scope; nothing else about the client is touched.
const readRevoke = () => ((process.env.SSO_REVOKE_M2M ?? process.env.REVOKE_M2M) || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// WHAT: The scope granted alongside the client_credentials grant, overridable per run.
// WHY: this was hard-wired to `manage_permissions` - "rewrite any user's app-permission
//      records at SSO" - which is the right scope for almost nothing. A content pipeline that
//      writes provider records to classscout wants `classscout:ingest.write` and must never
//      hold the other. Set M2M_SCOPE to grant least privilege; the old value stays the default
//      only so an existing documented invocation keeps behaving as its operator expects.
const readScope = () => ((process.env.SSO_M2M_SCOPE ?? process.env.M2M_SCOPE) || 'manage_permissions').trim()

export async function enableM2mClients({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'enable-m2m-clients', argv, ...guardOptions })
  try {
    return await reconcile(guard)
  } finally {
    await guard.close()
  }
}

async function reconcile(guard) {
  loadLocalEnv()
  const ONLY = readOnly()
  const REVOKE = readRevoke()
  const M2M_SCOPE = readScope()

  // WHAT: Refuse to run against a build where manage_permissions is not a registered scope.
  // WHY: This script strips scopes missing from ALL_SCOPE_IDS. On a checkout predating the
  //      change that registered manage_permissions, it would classify that scope as dead
  //      and remove it from clients that legitimately hold it - silently breaking the very
  //      machine-to-machine access this script exists to enable.
  if (!ALL_SCOPE_IDS.includes(M2M_SCOPE)) {
    throw new GuardError(
      `'${M2M_SCOPE}' is not registered in lib/oauth/scopes.mjs on this checkout. ` +
      'Running now would strip it from clients that already have it. Update to a build ' +
      'that registers the scope before running this script.',
      1,
      'unknown_scope',
    )
  }

  const records = await guard.db.collection('oauthClients').find({}).toArray()

  console.log(`${records.length} client(s) found\n`)

  const plan = []

  for (const client of records) {
    const label = client.name || client.client_id
    // WHAT: only an explicitly named client is ever a grant target.
    // WHY: see the M2M_CLIENTS note above - a bare run must not hand out machine access.
    const targeted = ONLY.includes(client.name) || ONLY.includes(client.client_id)

    const grants = Array.isArray(client.grant_types) ? [...client.grant_types] : []
    const scopes = Array.isArray(client.allowed_scopes) ? [...client.allowed_scopes] : []

    // WHAT: Scopes the SSO does not define are unusable - /authorize rejects them with
    //       invalid_scope, and nothing reads them. Strip them regardless of eligibility.
    const deadScopes = scopes.filter((s) => !ALL_SCOPE_IDS.includes(s))

    // WHAT: Revocation wins over every other rule for a named client.
    // WHY: An operator naming a client in REVOKE_M2M is stating it must not hold
    //      machine access; that must not be re-granted by the eligibility pass in the
    //      same run.
    const revoking = REVOKE.includes(client.name) || REVOKE.includes(client.client_id)

    // WHAT: Naming a client explicitly in M2M_CLIENTS lifts a previous exclusion.
    // WHY: Spelling out a single client is a deliberate statement, the same way
    //      REVOKE_M2M is. A bare run across every client must never lift it silently.
    const explicit = ONLY.length > 0 && (ONLY.includes(client.name) || ONLY.includes(client.client_id))
    const clearingExclusion = Boolean(explicit && !revoking && client.m2m_excluded)

    const { eligible, reason } = classify(clearingExclusion ? { ...client, m2m_excluded: false } : client)
    const addGrant = !revoking && targeted && eligible && !grants.includes('client_credentials')
    const addScope = !revoking && targeted && eligible && !scopes.includes(M2M_SCOPE)
    const dropGrant = revoking && grants.includes('client_credentials')
    const dropScope = revoking && scopes.includes(M2M_SCOPE)
    const settingExclusion = Boolean(revoking && !client.m2m_excluded)

    if (!deadScopes.length && !addGrant && !addScope && !dropGrant && !dropScope && !settingExclusion && !clearingExclusion) {
      const why = revoking ? 'already revoked and excluded' : !targeted ? 'not targeted' : eligible ? 'already correct' : reason
      console.log(`  ${label.padEnd(22)} no change (${why})`)
      continue
    }

    let nextGrants = addGrant ? [...grants, 'client_credentials'] : grants
    if (dropGrant) nextGrants = nextGrants.filter((g) => g !== 'client_credentials')

    let nextScopes = scopes.filter((s) => !deadScopes.includes(s))
    if (addScope) nextScopes.push(M2M_SCOPE)
    if (dropScope) nextScopes = nextScopes.filter((s) => s !== M2M_SCOPE)

    const actions = []
    if (settingExclusion) actions.push('(excluding from future runs)')
    if (clearingExclusion) actions.push('(lifting previous exclusion)')
    if (addGrant) actions.push('+client_credentials')
    if (addScope) actions.push(`+${M2M_SCOPE}`)
    if (dropGrant) actions.push('-client_credentials')
    if (dropScope) actions.push(`-${M2M_SCOPE}`)
    if (deadScopes.length) actions.push(`-[${deadScopes.join(', ')}]`)
    if (targeted && !eligible) actions.push(`(M2M skipped: ${reason})`)

    console.log(`  ${label.padEnd(22)} ${actions.join('  ')}`)

    plan.push({
      client_id: client.client_id,
      label,
      nextGrants,
      nextScopes,
      m2mExcluded: revoking ? true : clearingExclusion ? false : undefined,
    })
  }

  if (!plan.length) {
    console.log('\nNothing to change.')
    return guard.apply()
  }

  console.log(`\n${plan.length} client(s) to update.`)
  for (const item of plan) {
    const set = {
      grant_types: item.nextGrants,
      allowed_scopes: item.nextScopes,
      updated_at: new Date(),
    }
    // WHAT: Persist the exclusion decision alongside the grant change.
    // WHY: Without it the revocation is invisible to the next run, which would
    //      re-grant the credential. Only set when revoking or explicitly lifting.
    if (item.m2mExcluded !== undefined) set.m2m_excluded = item.m2mExcluded

    await guard.plan({ collection: 'oauthClients', filter: { client_id: item.client_id }, update: { $set: set } })
  }

  const report = await guard.apply()
  if (report.mode === 'apply') {
    console.log(`\n${plan.length} client(s) updated.`)
    console.log('Existing tokens are unaffected. Clients granted client_credentials need')
    console.log('their client_secret to request a token; rotate one with scripts/regenerate-client-secret.mjs.')
  }
  return report
}

// WHAT: Only run when invoked directly, not when imported.
// WHY: classify() is exported so its eligibility rules can be tested; importing the module
//      must never connect to a database.
if (isMain(import.meta.url)) {
  runGuarded(() => enableM2mClients())
}
