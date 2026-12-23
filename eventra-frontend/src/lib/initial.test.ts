import { describe, expect, it } from 'vitest'
import { initial, initials } from './initial'

describe('initial', () => {
  it.each([
    ['Harbor Lights', 'H'],
    ['dana', 'D'],
    ['🎷 Late Jazz', 'L'],
    ['#SummerSound', 'S'],
    ['Đêm Nhạc', 'Đ'],
    ['  Ólafur', 'Ó'],
    ['王秀英', '王'],
  ])('%j -> %j', (text, expected) => {
    expect(initial(text)).toBe(expected)
  })

  it('falls back when there is no letter at all', () => {
    expect(initial('🦊')).toBe('?')
    expect(initial('', '')).toBe('')
  })
})

it('joins two initials, or falls back to one question mark', () => {
  expect(initials({ first_name: 'Olivia', last_name: 'Bennett' })).toBe('OB')
  expect(initials({ first_name: 'Olivia', last_name: '' })).toBe('O')
  expect(initials({ first_name: '', last_name: '' })).toBe('?')
})
