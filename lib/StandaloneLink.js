import { Anchor } from '@sovereignsquad/gds-core/server'

/** A link that stands alone, high enough to tap. Links inside a sentence stay a plain Anchor. */
export default function StandaloneLink(props) {
  return <Anchor display="inline-flex" mih="var(--gds-control-height-md)" style={{ alignItems: 'center' }} {...props} />
}
