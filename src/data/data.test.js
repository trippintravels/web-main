// Unit test for the dead-link gate: destinationHref returns a hash href only for a
// region whose page is live (listed in LIVE_REGIONS), else null so the nav/footer
// render it as plain text instead of a link to nothing.
import { describe, expect, test } from 'vitest'
import { destinationHref, LIVE_REGIONS } from '@/data/data.js'

describe('destinationHref', () => {
  test('returns a hash href for every live region', () => {
    for (const slug of LIVE_REGIONS) {
      expect(destinationHref(slug)).toBe(`#/destinations/${slug}`)
    }
  })
  test('returns null for a region with no page yet', () => {
    expect(destinationHref('bhutan')).toBeNull()
    expect(destinationHref('')).toBeNull()
  })
})
