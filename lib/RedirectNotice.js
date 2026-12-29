/**
 * lib/RedirectNotice.js
 * WHAT: The short notice shown on /account or / when a redirect target was refused by the
 *       redirect policy (lib/clientRedirect.js adds `?redirect_notice=1`).
 * WHY: A refused link must land somewhere safe with an explanation, never a blank page.
 *      GDS InlineAlert, role="status", focused on arrival so screen readers announce it.
 */
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/router'
import { InlineAlert } from '@sovereignsquad/gds-core/server'
import { REDIRECT_NOTICE_TEXT } from './clientRedirect.js'

export default function RedirectNotice({ text = REDIRECT_NOTICE_TEXT }) {
  const router = useRouter()
  const ref = useRef(null)
  const show = router.isReady && router.query.redirect_notice === '1'

  useEffect(() => {
    if (show && ref.current) ref.current.focus()
  }, [show])

  if (!show) return null
  return <InlineAlert focusable ref={ref} severity="info" title={text} />
}
