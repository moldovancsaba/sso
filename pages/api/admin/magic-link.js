/**
 * pages/api/admin/magic-link.js — the admin link made by scripts/generate-magic-link.mjs (?t=...)
 * WHAT: Works like pages/api/admin/magic-login.js, and keeps to SSO_ADMIN_MAGIC_ALLOWED_EMAILS
 *       when that list is set.
 */
import { openAdminLink } from './magic-login.js'

function isAllowed(email) {
  const allowed = ((process.env.SSO_ADMIN_MAGIC_ALLOWED_EMAILS ?? process.env.ADMIN_MAGIC_ALLOWED_EMAILS) || '')
    .split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean)
  return !allowed.length || allowed.includes(email)
}

export default function handler(req, res) {
  return openAdminLink(req, res, { kind: 'admin-script', mayUse: isAllowed })
}
