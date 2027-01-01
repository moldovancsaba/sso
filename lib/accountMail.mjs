/**
 * lib/accountMail.mjs — e-mails that anyone can ask for by typing an address
 * WHAT: Sends the e-mail (or nothing, when there is no account) and says whether the mail
 *       service works.
 * WHY: The answer must be the same for an address with and without an account, also when the
 *      mail service is down, and must take about the same time.
 */
import { isMailServiceUp } from './email.mjs'
import logger from './logger.mjs'

const MIN_ANSWER_MS = process.env.NODE_ENV === 'test' ? 0 : 1500

export const MAIL_FAILED = Object.freeze({
  error: 'email_failed',
  message: 'We could not send the e-mail. Please try again in a few minutes.',
})

/**
 * @param {() => Promise<boolean>} send - answers true when it sent the e-mail, false when there is
 *        no one to write to
 * @returns {Promise<boolean>} false when the mail service cannot send anything now
 */
export async function sendAccountMail(send) {
  const work = async () => {
    try {
      if (await send()) return true
    } catch (error) {
      logger.error('Account e-mail failed', { event: 'account_mail_failed', error: error.message })
    }
    return isMailServiceUp()
  }
  const [works] = await Promise.all([work(), new Promise((resolve) => setTimeout(resolve, MIN_ANSWER_MS))])
  return works
}
