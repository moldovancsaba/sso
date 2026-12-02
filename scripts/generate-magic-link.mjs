#!/usr/bin/env node
// scripts/generate-magic-link.mjs
// WHAT: Generates a one-time, time-limited magic link for admin login.
// HOW: Opens the write guard first (target shown; a dry run unless --apply, and --apply asks for
//      the database name), then lib/magic.mjs createMagicToken stores the one-time token record
//      and the full /api/admin/magic-link?t=... URL is printed.
// SECURITY: The URL is a login credential until it is used or expires; it is the only secret
//           printed. Database and signing settings are never printed.
//
//   SSO_NEW_MAGIC_EMAIL=<admin e-mail> node scripts/generate-magic-link.mjs            # dry run
//   SSO_NEW_MAGIC_EMAIL=<admin e-mail> node scripts/generate-magic-link.mjs --apply    # create the link
//   (--email=<admin e-mail> works instead of SSO_NEW_MAGIC_EMAIL)

import { openWriteGuard, runGuarded } from './lib/writeGuard.mjs'
import { argValue, isMain, loadLocalEnv, requireEmail } from './lib/scriptCli.mjs'
import { createMagicToken } from '../lib/magic.mjs'
import { getBaseUrl } from '../lib/baseUrl.mjs'

export async function generateMagicLink({ argv = process.argv.slice(2), guardOptions = {} } = {}) {
  const guard = await openWriteGuard({ script: 'generate-magic-link', argv, ...guardOptions })
  try {
    loadLocalEnv() // magic-link secret and base URL
    const email = requireEmail(argValue(argv, 'email') ?? (process.env.SSO_NEW_MAGIC_EMAIL ?? process.env.NEW_MAGIC_EMAIL), 'usage: SSO_NEW_MAGIC_EMAIL=<admin e-mail> node scripts/generate-magic-link.mjs [--apply]')
    const ttl = Number((process.env.SSO_MAGIC_TTL_SECONDS ?? process.env.MAGIC_TTL_SECONDS) || 900)

    if (guard.dryRun) {
      console.log(`adminMagicTokens: would insert 1 one-time token for ${email} (valid ${ttl} s)`)
      return await guard.apply()
    }
    const { token, expiresAt } = await createMagicToken(email, ttl)
    const url = `${getBaseUrl().replace(/\/$/, '')}/api/admin/magic-link?t=${encodeURIComponent(token)}`
    console.log(JSON.stringify({ url, expiresAt }, null, 2))
    return { url, expiresAt }
  } finally {
    await guard.close()
  }
}

if (isMain(import.meta.url)) {
  runGuarded(() => generateMagicLink())
}
