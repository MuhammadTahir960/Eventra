import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useHasPassed } from './hooks'

describe('useHasPassed', () => {
  afterEach(() => vi.useRealTimers())

  it('flips once when the deadline passes, and never without one', () => {
    vi.useFakeTimers()
    const deadline = new Date(Date.now() + 5_000)
    const { result } = renderHook(() => useHasPassed(deadline))
    expect(result.current).toBe(false)

    act(() => vi.advanceTimersByTime(4_999))
    expect(result.current).toBe(false)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(true)

    expect(renderHook(() => useHasPassed(null)).result.current).toBe(false)
  })

  it('is true straight away for a deadline already gone', () => {
    vi.useFakeTimers()
    const gone = new Date(Date.now() - 1_000)
    const { result } = renderHook(() => useHasPassed(gone))
    // On the first render, so checkout never fetches for an expired booking
    expect(result.current).toBe(true)
  })
})
