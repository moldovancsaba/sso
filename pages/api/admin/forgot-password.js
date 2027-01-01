/**
 * pages/api/admin/forgot-password.js - no longer in use
 * WHAT: Answers 410. Admins sign in with their normal account and set a new password at
 *       /forgot-password like every user.
 */
export default function handler(_req, res) {
  return res.status(410).json({
    error: 'gone',
    message: 'Use the account password reset at /forgot-password',
  })
}
