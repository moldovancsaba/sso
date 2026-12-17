/**
 * The admin dashboard counts and the demo account facts render through GDS components.
 * Pages are JSX and are not imported here; the check reads their source.
 */
import { readFileSync } from 'node:fs'

const ROOT = new URL('..', import.meta.url).pathname
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8')

describe('GDS card adoption (#191)', () => {
  it('admin dashboard renders counts with MetricCard and no fixed status card', () => {
    const source = read('pages/admin/dashboard.js')
    expect(source).toMatch(/import \{[^}]*\bMetricCard\b[^}]*\} from '@sovereignsquad\/gds-core\/server'/)
    expect(source).not.toMatch(/function StatCard\b/)
    expect(source).not.toMatch(/value="Operational"/)
  })

  it('demo page renders account facts with DetailFactsTable', () => {
    const source = read('pages/demo.js')
    expect(source).toMatch(/import \{[^}]*\bDetailFactsTable\b[^}]*\} from '@sovereignsquad\/gds-core\/server'/)
    expect(source).not.toMatch(/function InfoCard\b/)
  })
})
