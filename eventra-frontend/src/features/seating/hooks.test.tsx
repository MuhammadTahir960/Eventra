import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { seatingApi } from './api'
import { useLiveSeats } from './hooks'
import type { SeatMapData } from './types'
import { seatItem } from '@/test/render-page'
import { FakeSocket, openSocket } from '@/test/fake-socket'

vi.mock('./api', () => ({
  seatingApi: { getSeats: vi.fn(), getSocketTicket: vi.fn() },
}))

const EVENT_ID = 'a3333333-3333-4333-8333-333333333333'
const OTHER_ID = 'a4444444-4444-4444-8444-444444444444'

afterEach(() => {
  vi.unstubAllGlobals()
  FakeSocket.last = undefined
})

describe('useLiveSeats', () => {
  it('keeps socket updates that arrive while the seats load', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.mocked(seatingApi.getSocketTicket).mockResolvedValue({
      ticket: 't',
      expires_at: '2026-12-15T12:00:00Z',
    })
    let answer: (value: SeatMapData) => void = () => {}
    vi.mocked(seatingApi.getSeats).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )
    const client = new QueryClient()
    const { result } = renderHook(() => useLiveSeats(EVENT_ID, 'show'), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })

    await openSocket()
    await waitFor(() => expect(seatingApi.getSeats).toHaveBeenCalled())

    // The list was read before this hold, so only the socket knows about it
    FakeSocket.last!.send(seatItem('s1', { status: 'held' }))
    answer({
      layout: { name: 'Main', elements: [] },
      closed_sections: [],
      seats: [
        seatItem('s1', { status: 'available' }),
        seatItem('s2', { status: 'available' }),
      ],
    })
    await waitFor(() =>
      expect(result.current.seats.data?.seats.map((s) => s.status)).toEqual([
        'held',
        'available',
      ]),
    )

    FakeSocket.last!.send(seatItem('s2', { status: 'booked' }))
    await waitFor(() =>
      expect(result.current.seats.data?.seats.map((s) => s.status)).toEqual([
        'held',
        'booked',
      ]),
    )
  })

  it('starts another event as connecting and loads it after its socket opens', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.mocked(seatingApi.getSocketTicket).mockResolvedValue({
      ticket: 't',
      expires_at: '2026-12-15T12:00:00Z',
    })
    vi.mocked(seatingApi.getSeats).mockResolvedValue({
      layout: { name: 'Main', elements: [] },
      closed_sections: [],
      seats: [seatItem('s1', { status: 'available' })],
    })
    const client = new QueryClient()
    const { result, rerender } = renderHook(
      ({ id, slug }) => useLiveSeats(id, slug),
      {
        initialProps: { id: EVENT_ID, slug: 'show' },
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    )
    await openSocket()
    await waitFor(() => expect(result.current.connection).toBe('live'))
    vi.mocked(seatingApi.getSeats).mockClear()

    const first = FakeSocket.last
    rerender({ id: OTHER_ID, slug: 'other' })
    expect(result.current.connection).toBe('connecting')
    await waitFor(() => expect(FakeSocket.last).not.toBe(first))
    expect(seatingApi.getSeats).not.toHaveBeenCalled()

    act(() => FakeSocket.last!.onopen())
    await waitFor(() => expect(result.current.connection).toBe('live'))
    await waitFor(() =>
      expect(seatingApi.getSeats).toHaveBeenCalledWith(
        OTHER_ID,
        expect.anything(),
      ),
    )
    expect(seatingApi.getSeats).toHaveBeenCalledTimes(1)
  })
})
