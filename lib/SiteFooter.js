/**
 * lib/SiteFooter.js
 * WHAT: The footer of the public pages: what this site is, and the links every visitor may need.
 */
import { PublicBrandFooter } from '@sovereignsquad/gds-core/server'

const links = [
  { id: 'home', label: 'Home', href: '/' },
  { id: 'privacy', label: 'Privacy policy', href: '/privacy' },
  { id: 'terms', label: 'Terms of service', href: '/terms' },
  { id: 'data-deletion', label: 'Delete my data', href: '/data-deletion' },
  { id: 'docs', label: 'For developers', href: '/docs' },
]

export default function SiteFooter() {
  return (
    <PublicBrandFooter
      brandTitle="DoneIsBetter"
      compact
      description="One account for all our apps."
      legal="© DoneIsBetter. All rights reserved."
      links={links}
    />
  )
}
