import { isUserDisabled, AccountDisabledError, isAccountDisabledError, accountDisabledLoginPath } from '../lib/userStatus.mjs'

describe('account status predicate', () => {
  test('disabled is blocked', () => {
    expect(isUserDisabled({ status: 'disabled' })).toBe(true)
  })

  test('missing, active and other values are not', () => {
    expect(isUserDisabled({})).toBe(false)
    expect(isUserDisabled({ status: 'active' })).toBe(false)
    expect(isUserDisabled({ status: 'suspended' })).toBe(false)
    expect(isUserDisabled({ status: null })).toBe(false)
    expect(isUserDisabled(null)).toBe(false)
  })

  test('the error carries code account_disabled', () => {
    const err = new AccountDisabledError()
    expect(err.code).toBe('account_disabled')
    expect(isAccountDisabledError(err)).toBe(true)
    expect(isAccountDisabledError(new Error('x'))).toBe(false)
  })

  test('the login path keeps the OAuth request', () => {
    expect(accountDisabledLoginPath()).toBe('/login?error=account_disabled')
    expect(accountDisabledLoginPath('abc')).toBe('/login?error=account_disabled&oauth_request=abc')
  })
})
