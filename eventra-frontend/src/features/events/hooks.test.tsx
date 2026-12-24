import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { eventItem, page } from '@/test/render-page'
import { useEvent, useEventLink } from './hooks'

vi.mock('@/lib/api-client', () => ({ apiFetch: vi.fn() }))

const ID = 'a2222222-2222-4222-8222-222222222222'

describe('useEventLink', () => {
  it('asks once for the link a pointer rests on, not for those it crossed', async () => {
    vi.useFakeTimers()
    vi.mocked(apiFetch).mockReset().mockResolvedValue([])
    const { result } = renderHook(() => ['a', 'b', 'c'].map(useEventLink), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    })

    for (const link of result.current) link.onPointerEnter()
    await vi.advanceTimersByTimeAsync(500)
    vi.useRealTimers()

    expect(vi.mocked(apiFetch).mock.calls.map(([path]) => path)).toEqual([
      '/events/c/ticket-tiers/',
    ])
  })
})

describe('useEvent', () => {
  it('draws an event a list already holds, until its own copy arrives', async () => {
    const client = new QueryClient()
    const listed = eventItem(ID, 'The Glass Orchard')
    client.setQueryData(['events', 'list', {}, 'hour'], page([listed]))
    let answer: (value: unknown) => void = () => {}
    vi.mocked(apiFetch).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )

    const { result } = renderHook(() => useEvent(ID), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })

    expect(result.current.data).toBe(listed)
    expect(result.current.isPlaceholderData).toBe(true)

    const full = { ...listed, description: 'The whole story.' }
    answer(full)
    await waitFor(() => expect(result.current.data).toEqual(full))
    expect(result.current.isPlaceholderData).toBe(false)
  })
})
