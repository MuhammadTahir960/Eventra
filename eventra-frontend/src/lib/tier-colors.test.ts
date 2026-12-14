import { describe, expect, it } from 'vitest'
import { tierRanks } from './tier-colors'

describe('tierRanks', () => {
  it('ranks tiers dearest first, ties by name, unpriced last', () => {
    const ranks = tierRanks(
      [
        { key: 'a', name: 'Stalls', price: '40.00' },
        { key: 'b', name: 'Box', price: '120.00' },
        { key: 'c', name: 'Circle', price: '40.00' },
        { key: 'd', name: 'New tier', price: '' },
      ],
      (t) => t.key,
    )
    expect([...ranks]).toEqual([
      ['b', 0],
      ['c', 1],
      ['a', 2],
      ['d', 3],
    ])
  })
})
