/**
 * scripts/lib/scriptSafetyRules.mjs — the repository guardrail rules for files under scripts/
 *
 * WHAT: Pure functions over (file path, file text) so they can be tested on fixture text without
 *       git. scripts/check-repo-guardrails.mjs runs them over every tracked file in scripts/.
 *   1. A script that writes to MongoDB (a direct write call, or an import of a known lib/ writer)
 *      must import the write guard (scripts/lib/writeGuard.mjs).
 *   2. deleteMany, collection drop and replaceOne are banned in scripts/ outright.
 *   3. No password literals: bcrypt.hash / bcrypt.compare with a string literal first argument,
 *      or a password-named variable assigned a string literal of 6+ characters.
 * WHY: scripts/ held a committed admin password and ~40 scripts that wrote to production with no
 *      preview, backup or confirmation, including deleteMany on accounts and admin grants
 *      (security-embargo issue 36). These rules keep both from coming back.
 * LIMIT: the lib/ writer list is explicit. A new lib/ function that writes must be added here.
 */
import path from 'node:path'

export const GUARD_FILE = 'scripts/lib/writeGuard.mjs'

// Files that implement the guard or these rules; they name the patterns they police.
export const SCRIPT_RULE_EXEMPT = new Set([
  GUARD_FILE,
  'scripts/lib/scriptSafetyRules.mjs',
  'scripts/check-repo-guardrails.mjs',
])

export const DIRECT_WRITE_PATTERN = /\.(insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|findOneAndUpdate|replaceOne|bulkWrite|drop|createIndex)\(/
export const BANNED_SCRIPT_PATTERNS = [
  { pattern: /deleteMany\(/, label: 'deleteMany(' },
  { pattern: /\.drop\(/, label: '.drop(' },
  { pattern: /replaceOne\(/, label: 'replaceOne(' },
]
export const BCRYPT_LITERAL_PATTERN = /bcrypt\.(?:hash|compare)\(\s*['"`]/
export const PASSWORD_LITERAL_PATTERN = /(default|test|new)?password\s*=\s*['"][^'"]{6,}['"]/i

// lib/ functions that write to MongoDB (or create indexes), keyed by module path.
export const LIB_WRITERS = {
  'lib/oauth/clients.mjs': ['registerClient', 'updateClient', 'regenerateClientSecret', 'deleteClient'],
  'lib/oauth/branding.mjs': ['updateClientBranding'],
  'lib/oauth/codes.mjs': ['createAuthorizationCode', 'validateAndConsumeCode', 'revokeAuthorizationCode'],
  'lib/oauth/authorizationRequests.mjs': ['createAuthorizationRequest', 'consumeAuthorizationRequest'],
  'lib/oauth/consents.mjs': ['recordUserConsent'],
  'lib/oauth/consentDecision.mjs': ['decideAuthorizationRequest'],
  'lib/oauth/tokens.mjs': ['generateAccessToken', 'generateIdToken', 'generateRefreshToken', 'revokeRefreshToken', 'revokeUserRefreshTokens'],
  'lib/publicUsers.mjs': ['createPublicUser', 'ensurePublicUserId', 'updatePublicUserPassword', 'updatePublicUser', 'resetPassword', 'setEmailVerified'],
  'lib/publicSessions.mjs': ['createPublicSession', 'revokePublicSession', 'revokeAllUserSessions'],
  'lib/sessions.mjs': ['createSession', 'revokeSession', 'revokeUserSessions'],
  'lib/appPermissions.mjs': ['getAppPermission', 'createAppPermission', 'updateAppPermission', 'updateLastAccessed', 'deleteAppPermission', 'upsertPermissionForAdmin', 'revokePermissionForAdmin'],
  'lib/appAccessLogs.mjs': ['logAccessAttempt'],
  'lib/magic.mjs': ['createMagicToken', 'consumeMagicToken', 'createPublicMagicToken', 'consumePublicMagicToken'],
  'lib/users.mjs': ['getUsersCollection', 'createUser', 'ensureUserUuid', 'updateUserPassword', 'updateUser', 'deleteUser'],
  'lib/accountLinking.mjs': ['removePassword'],
  'lib/passwordReset.mjs': ['issue', 'consume', 'invalidateByUser'],
  'lib/emailOwnership.mjs': ['sendConfirmationLink', 'confirmEmailOwner'],
  'lib/socialSignIn.mjs': ['signInWithProvider', 'connectProvider'],
  'lib/loginPin.mjs': ['ensurePinIndexes'],
  'lib/orgUsers.mjs': ['createOrgUser', 'updateOrgUser', 'deleteOrgUser'],
  'lib/organizations.mjs': ['createOrganization', 'updateOrganization', 'deleteOrganization'],
  'lib/enterpriseConnections.mjs': ['createEnterpriseConnection', 'updateEnterpriseConnection', 'deleteEnterpriseConnection'],
  'lib/orgEmailConfig.mjs': ['setOrgEmailConfig', 'deleteOrgEmailConfig'],
  'lib/resourcePasswords.mjs': ['getOrCreateResourcePassword'],
  'lib/google.mjs': ['linkOrCreateUser'],
  'lib/facebook.mjs': ['linkOrCreateUser'],
}

const CODE_FILE = /\.(mjs|cjs|js|ts)$/

/** Removes // line comments and block-comment lines, so prose about a pattern is not code. */
export function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`])\/\/.*$/, '$1'))
    .join('\n')
}

function resolveLibModule(file, specifier) {
  if (!specifier.startsWith('.')) return null
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
}

/** Names of known lib/ writers this file imports (static or dynamic). */
export function importedLibWriters(file, text) {
  const code = stripComments(text)
  const found = []
  const record = (specifier, names) => {
    const mod = resolveLibModule(file, specifier)
    const writers = mod && LIB_WRITERS[mod]
    if (!writers) return
    for (const raw of names.split(',')) {
      const name = raw.trim().split(/\s+as\s+|\s*:\s*/)[0].trim()
      if (writers.includes(name)) found.push(`${name} (${mod})`)
    }
  }
  for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) record(m[2], m[1])
  for (const m of code.matchAll(/\{([^}]*)\}\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*\)/g)) record(m[2], m[1])
  // Namespace imports: `import * as x from '../lib/…'` then `x.writer(`.
  for (const m of code.matchAll(/import\s*\*\s*as\s+(\w+)\s+from\s*['"]([^'"]+)['"]/g)) {
    const mod = resolveLibModule(file, m[2])
    for (const name of (mod && LIB_WRITERS[mod]) || []) {
      if (new RegExp(`\\b${m[1]}\\.${name}\\(`).test(code)) found.push(`${name} (${mod})`)
    }
  }
  return found
}

/** The import specifier a file at `file` must use for the guard. */
export function guardSpecifierFor(file) {
  const rel = path.posix.relative(path.posix.dirname(file), GUARD_FILE)
  return rel.startsWith('.') ? rel : `./${rel}`
}

export function importsWriteGuard(file, text) {
  const spec = guardSpecifierFor(file).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`(?:from\\s*|import\\(\\s*)['"]${spec}['"]`).test(stripComments(text))
}

/**
 * checkScriptFile
 * @param {string} file  repo-relative path (posix)
 * @param {string} text  file contents
 * @returns {string[]} offences, empty when the file is clean
 */
export function checkScriptFile(file, text) {
  if (!file.startsWith('scripts/') || SCRIPT_RULE_EXEMPT.has(file)) return []
  const offences = []
  const isCode = CODE_FILE.test(file)
  const code = isCode ? stripComments(text) : text

  if (isCode) {
    const direct = code.match(DIRECT_WRITE_PATTERN)
    const writers = importedLibWriters(file, text)
    if ((direct || writers.length) && !importsWriteGuard(file, text)) {
      const why = direct ? `calls .${direct[1]}()` : `imports ${writers.join(', ')}`
      offences.push(`${file}: writes to MongoDB (${why}) without importing ${guardSpecifierFor(file)}`)
    }
  }
  for (const { pattern, label } of BANNED_SCRIPT_PATTERNS) {
    if (pattern.test(text)) offences.push(`${file}: ${label} is banned in scripts/ (use field-scoped marking through the write guard)`)
  }
  if (BCRYPT_LITERAL_PATTERN.test(text)) offences.push(`${file}: bcrypt called with a string literal (a password in code)`)
  if (PASSWORD_LITERAL_PATTERN.test(text)) offences.push(`${file}: password-named variable assigned a string literal`)
  return offences
}

/** Runs checkScriptFile over many files. `read(file)` returns the text, or null to skip. */
export function findScriptSafetyViolations(files, read) {
  const offences = []
  for (const file of files) {
    if (!file.startsWith('scripts/') || SCRIPT_RULE_EXEMPT.has(file)) continue
    const text = read(file)
    if (text === null || text === undefined) continue
    offences.push(...checkScriptFile(file, text))
  }
  return offences
}
