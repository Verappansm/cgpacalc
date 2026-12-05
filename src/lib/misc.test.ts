import { beforeEach, describe, expect, it } from 'vitest'
import { rateLimit, resetRateLimits } from './rate-limit'
import { semSortKey, toTabId } from './constants'

describe('rateLimit', () => {
  beforeEach(() => resetRateLimits())

  it('allows up to the limit, then reports seconds to wait, then resets', () => {
    const t0 = 1_000_000
    expect(rateLimit('ip', 2, 60_000, t0)).toBeNull()
    expect(rateLimit('ip', 2, 60_000, t0 + 1)).toBeNull()
    expect(rateLimit('ip', 2, 60_000, t0 + 2)).toBe(60)
    expect(rateLimit('other', 2, 60_000, t0 + 2)).toBeNull()
    expect(rateLimit('ip', 2, 60_000, t0 + 60_000)).toBeNull()
  })
})

describe('semSortKey', () => {
  it('orders Fall → Winter → Summer within a year, then by year', () => {
    const labels = ['Winter Semester 2023-24', 'Fall Semester 2024-25', 'Summer Semester 2023-24', 'Fall Semester 2023-24']
    expect([...labels].sort((a, b) => semSortKey(a) - semSortKey(b))).toEqual([
      'Fall Semester 2023-24', 'Winter Semester 2023-24', 'Summer Semester 2023-24', 'Fall Semester 2024-25',
    ])
  })
})

describe('toTabId', () => {
  it('falls back to gpa for unknown or missing tabs', () => {
    expect(toTabId('analytics')).toBe('analytics')
    expect(toTabId('xyz')).toBe('gpa')
    expect(toTabId(null)).toBe('gpa')
  })
})
