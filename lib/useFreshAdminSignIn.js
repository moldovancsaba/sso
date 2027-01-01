import { useGdsConfirm } from '@sovereignsquad/gds-core/client'
import {
  fetchAdminJson,
  getCurrentAdminPath,
  isAuthRedirectError,
  needsFreshAdminSignIn,
  redirectToAdminLogin,
} from './adminAuthFlow.js'

/**
 * useFreshAdminSignIn
 * WHAT: Returns an async check to run before a form or a decision is opened. True means go on.
 * WHY: The server refuses changes from a sign-in older than 15 minutes. Asking first means nobody
 *      types a long form that the forced sign-in then throws away.
 */
export function useFreshAdminSignIn() {
  const { confirm } = useGdsConfirm()

  return async function ensureFreshSignIn() {
    try {
      if (!needsFreshAdminSignIn(await fetchAdminJson('/api/admin/session'))) return true
    } catch (error) {
      // Any other failure is left to the save itself, which reports it.
      return !isAuthRedirectError(error)
    }

    const confirmed = await confirm({
      title: 'Please sign in again',
      message: 'Changes need a recent sign-in. Sign in again and you will come back to this page.',
      confirmLabel: 'Sign in again',
    })
    if (confirmed) redirectToAdminLogin(getCurrentAdminPath(), { reauth: true })
    return false
  }
}
