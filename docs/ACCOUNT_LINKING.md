# Account Linking

One person with one e-mail address has one account, whatever way they sign in: password, Google, Facebook or an e-mailed link.

## Who gets into which account

The rule is `decideLink()` in `lib/socialSignIn.mjs`, for both providers.

| Sign-in | What happens |
| --- | --- |
| The Google or Facebook account is connected already | The same account opens. Nothing else changes, also when the address at the provider has changed |
| No account has this address | A new account. Its address counts as confirmed with Google when Google checked it. With Facebook the person gets a link to confirm it; the sign-in itself goes on |
| Google checked the address, and the address of the account is confirmed | Google is connected. Password and other providers stay |
| Google checked the address, and the address of the account is not confirmed | Google is connected and the address is confirmed. The password is removed, all other devices are signed out, and the person gets an e-mail with the way to a new password |
| Facebook, or a Google address that Google did not check, and an account has this address | No sign-in yet. The address of the account gets a link (30 minutes, once); the button on its page connects the provider and signs in. The browser shows `/link-account/check-inbox` |
| The account is disabled | No change, and the login page says why |

Connections made earlier stay as they are.

## Registration and password

- Registration never changes an existing account. The page says "Check your e-mail" for every address; the owner of an existing account gets an e-mail with links to sign in and to set a password.
- A person who has only Google or Facebook sets a password with **Forgot password** or on the account page.
- The password sign-in has one answer for every cause, and it names the other ways to sign in.

## Code

- `lib/socialSignIn.mjs`: the decision, connecting a provider, the e-mailed connection link
- `lib/emailOwnership.mjs`: confirming an address, removing an unconfirmed password
- `lib/accountLinking.mjs`: login methods of an account, unlinking, removing a password
- `lib/magic.mjs`, `pages/magic-link.js`, `pages/api/public/magic-login.js`: e-mailed links
- Tests: `__tests__/social-sign-in.test.mjs`, `__tests__/emailed-links.test.mjs`, `__tests__/public-register.test.mjs`

## Logs

No e-mail address, only ids: `sso_social_link_decision` {provider, decision, userId}, `sso_social_link_confirmation_sent`, `sso_social_link_confirmed`, `sso_unconfirmed_password_removed` {userId, sessionsRevoked, refreshTokensRevoked}, `sso_email_confirmation_sent`, `sso_register_created`, `sso_register_existing_email`, `public_login_failed`, `public_login_success`.

---

## Data Model

### publicUsers Collection

```javascript
{
  id: "uuid",                      // Application-level UUID
  _id: ObjectId,                   // MongoDB internal ID
  email: "user@example.com",       // Unique, case-insensitive
  name: "User Name",
  
  // Email+Password authentication
  passwordHash: "...",             // bcrypt hash (optional)
  emailVerified: true,
  
  // Social authentication providers
  socialProviders: {
    facebook: {
      id: "fb-user-id",
      email: "user@example.com",
      name: "User Name",
      picture: "https://...",
      linkedAt: "2025-12-21T00:00:00.000Z",
      lastLoginAt: "2025-12-21T00:00:00.000Z"
    },
    google: {
      id: "google-user-id",
      email: "user@example.com",
      name: "User Name",
      picture: "https://...",
      emailVerified: true,
      linkedAt: "2025-12-21T00:00:00.000Z",
      lastLoginAt: "2025-12-21T00:00:00.000Z"
    }
  },
  
  // Computed from passwordHash and socialProviders (not stored)
  // loginMethods: ["password", "facebook", "google"]
  
  createdAt: "2025-12-21T00:00:00.000Z",
  updatedAt: "2025-12-21T00:00:00.000Z",
  lastLoginAt: "2025-12-21T00:00:00.000Z"
}
```

**Key fields:**
- `passwordHash` — Optional, only present if user registered with email+password
- `socialProviders` — Object containing linked social providers
- `email` — Primary identifier, case-insensitive unique index

---

## Migration Guide

### For Existing Systems with Duplicates

If your system has duplicate accounts (multiple accounts with same email), use the migration script:

#### Step 1: Preview Changes (Dry Run)

```bash
node scripts/merge-duplicate-accounts.mjs
```

The script runs through the write guard (`scripts/lib/writeGuard.mjs`) and is a dry run unless
`--apply` is passed. This will:
- Show which accounts will be merged
- Display which account will be kept (oldest one)
- Preview social providers and password transfers
- **Not make any changes**

#### Step 2: Review Output

Check the output carefully:
```
target <host> / sso / DRY RUN (URI from .env.local)
3 e-mail address(es) with duplicate accounts
user1@example.com: keep <id>; disable <id>
publicUsers: 1 match, 1 would change
...
DRY RUN: nothing written. Re-run with --apply.
```

#### Step 3: Apply Migration

Once satisfied with the preview:

```bash
node scripts/merge-duplicate-accounts.mjs --apply
```

It asks for the database name, writes a backup, then:
- Keeps the oldest account for each email
- Merges all social providers into the primary account
- Transfers passwordHash if needed
- Transfers all sessions, OAuth tokens, and authorizations
- Disables the duplicate accounts with `{ status: 'disabled', mergedInto, mergedAt }` (nothing is deleted; undo with `node scripts/restore-write-backup.mjs --restore=<backup.ejson>`)

#### Migration Safety

The script is **idempotent** — safe to run multiple times. If no duplicates are found:
```
No duplicate accounts found; nothing to do.
```
