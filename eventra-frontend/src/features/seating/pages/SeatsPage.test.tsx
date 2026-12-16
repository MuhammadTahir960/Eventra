import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { eventItem, renderPage, seatItem } from '@/test/render-page'
import { FakeSocket, openSocket } from '@/test/fake-socket'
import type { Section } from '../map/core'
import { SeatsPage } from './SeatsPage'

// jsdom has no canvas: the map stands in as a button per standing area
vi.mock('../map/VenueMap', () => ({
  default: ({
    layout,
    onSection,
  }: {
    layout: { elements: Section[] }
    onSection: (el: Section) => void
  }) => (
    <div>
      {layout.elements
        .filter((el) => el.kind === 'standing')
        .map((el) => (
          <button key={el.id} type="button" onClick={() => onSection(el)}>
            Map: {el.name}
          </button>
        ))}
    </div>
  ),
}))
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))
// The real live-seat hook, with a stand-in socket each test opens
vi.stubGlobal('WebSocket', FakeSocket)

const EVENT_ID = '55555555-5555-4555-8555-555555555555'
const SEATS = [
  seatItem('a1', {}),
  seatItem('a2', { seat_number: 2, status: 'booked' }),
  seatItem('a3', { seat_number: 3, status: 'closed' }),
  seatItem('p1', {
    section: 'Pit',
    row_label: '',
    standing: true,
    ticket_tier: 't2',
    tier_name: 'Pit',
    price: '25.00',
  }),
  seatItem('p2', {
    section: 'Pit',
    row_label: '',
    seat_number: 2,
    standing: true,
    ticket_tier: 't2',
    tier_name: 'Pit',
    price: '25.00',
  }),
  seatItem('p3', {
    section: 'Pit',
    row_label: '',
    seat_number: 3,
    standing: true,
    ticket_tier: 't2',
    tier_name: 'Pit',
    price: '25.00',
    status: 'held',
  }),
]
const MAP = {
  layout: {
    name: 'Concert',
    elements: [
      {
        id: 'g',
        kind: 'rows',
        shape: 'grid',
        name: 'Stalls',
        rows: [['A', 2]],
        x: 0,
        y: 0,
        rot: 0,
        rowGap: 10,
        seatGap: 10,
      },
      {
        id: 'p',
        kind: 'standing',
        name: 'Pit',
        capacity: 3,
        points: [
          [0, 30],
          [40, 30],
          [40, 60],
        ],
      },
    ],
  },
  closed_sections: [],
  seats: SEATS,
}

// The server's side of holding: numbered seats by id, standing places by
// quantity (the next free ones), each release by seat
function serve(refuse: string[] = []) {
  const freeSpots = ['p1', 'p2']
  // Like the server, the seat list shows what's held
  const held = new Set<string>()
  vi.mocked(apiFetch).mockImplementation(async (path, init) => {
    if (path === `/events/${EVENT_ID}/`)
      return eventItem(EVENT_ID, 'Desert Lights Live', {
        slug: 'desert-lights',
        currency: 'aed',
        max_tickets_per_buyer: 10,
      })
    if (path === `/events/${EVENT_ID}/seats/`)
      return {
        ...MAP,
        seats: SEATS.map((s) =>
          held.has(s.id) ? { ...s, status: 'held' } : s,
        ),
      }
    if (path === `/events/${EVENT_ID}/seat-holds/` && init?.method === 'POST') {
      const body = init.body as {
        seat_ids?: string[]
        quantity?: number
      }
      const ids = body.seat_ids ?? freeSpots.splice(0, body.quantity)
      if (ids.some((seatId) => refuse.includes(seatId)))
        throw new ApiError(409, 'Seats already held or booked', {
          seat_ids: ids,
        })
      for (const seatId of ids) held.add(seatId)
      return {
        hold_id: 'h1',
        expires_at: '2030-01-01T12:05:00Z',
        seats: SEATS.filter((s) => ids.includes(s.id)).map((s) => ({
          ...s,
          status: 'held',
        })),
      }
    }
    if (
      path.startsWith(`/events/${EVENT_ID}/seat-holds/`) &&
      init?.method === 'DELETE'
    )
      held.delete(path.split('/').at(-2) ?? '')
    if (path === '/bookings/') return { id: 'b1' }
    if (path === '/auth/ws-tickets/') return { ticket: 't', expires_at: '' }
    return undefined
  })
  renderPage(<SeatsPage />, {
    url: `/events/${EVENT_ID}/seats`,
    path: '/events/:id/seats',
  })
  return openSocket()
}

const calls = (path: string, method: string) =>
  vi
    .mocked(apiFetch)
    .mock.calls.filter(([p, init]) => p === path && init?.method === method)

describe('SeatsPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    FakeSocket.last = undefined
  })

  it('holds a seat when it is picked and lets it go when it is picked again', async () => {
    await serve()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pick from a list' }),
    )
    expect(
      await screen.findByRole('button', {
        name: 'Stalls, row A, seat 2, Stalls, taken',
      }),
    ).toBeDisabled()
    // A seat the organizer closed isn't sold, so it isn't called taken
    expect(
      screen.getByRole('button', {
        name: 'Stalls, row A, seat 3, Stalls, not on sale',
      }),
    ).toBeDisabled()

    const a1 = await screen.findByRole('button', {
      name: 'Stalls, row A, seat 1, Stalls',
    })
    await waitFor(() =>
      expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'DELETE')).toHaveLength(
        1,
      ),
    )
    fireEvent.click(a1)
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    expect(
      await within(tickets).findByText('Stalls, row A, seat 1'),
    ).toBeInTheDocument()
    expect(within(tickets).getByText('1 of 10')).toBeInTheDocument()
    expect(within(tickets).getByRole('timer')).toHaveTextContent(
      'Seats held until',
    )
    expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'POST')[0][1]).toEqual({
      method: 'POST',
      body: { seat_ids: ['a1'] },
    })

    fireEvent.click(
      within(tickets).getByRole('button', {
        name: 'Remove Stalls, row A, seat 1',
      }),
    )
    await waitFor(() =>
      expect(
        calls(`/events/${EVENT_ID}/seat-holds/a1/`, 'DELETE'),
      ).toHaveLength(1),
    )
    expect(within(tickets).getByText('0 of 10')).toBeInTheDocument()
  })

  it('keeps picking locked when the old holds could not be released', async () => {
    // The page releases on entry, so the failure is set before it opens
    const opened = serve()
    const answer = vi.mocked(apiFetch).getMockImplementation()!
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (
        path === `/events/${EVENT_ID}/seat-holds/` &&
        init?.method === 'DELETE'
      )
        throw new ApiError(503, 'Service unavailable')
      return answer(path, init)
    })
    await opened
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pick from a list' }),
    )

    expect(
      await screen.findByText(
        'Seats can’t be picked right now. Reload the page to try again.',
      ),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('button', {
        name: 'Stalls, row A, seat 1, Stalls',
      }),
    ).toBeDisabled()
    expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'POST')).toHaveLength(0)
  })

  it('says when held places are lost, over an older message', async () => {
    await serve(['p1'])
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pick from a list' }),
    )
    await waitFor(() =>
      expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'DELETE')).toHaveLength(
        1,
      ),
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Stalls, row A, seat 1, Stalls',
      }),
    )
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    await within(tickets).findByText('1 of 10')
    // An older message: the standing place asked for next was taken
    fireEvent.click(screen.getByRole('button', { name: 'Show the map' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Map: Pit' }))
    fireEvent.click(screen.getByRole('button', { name: 'One more' }))
    await within(tickets).findByText('Pit was just taken. Pick another.')

    // Then the hold on seat 1 runs out and the socket says it's free again
    FakeSocket.last!.send(seatItem('a1', { status: 'available' }))

    expect(
      await within(tickets).findByText(
        'Stalls, row A, seat 1 is no longer held for you.',
      ),
    ).toBeInTheDocument()
    expect(
      within(tickets).queryByText('Pit was just taken. Pick another.'),
    ).not.toBeInTheDocument()
    expect(within(tickets).getByText('0 of 10')).toBeInTheDocument()
  })

  it('says so when a picked seat was just taken', async () => {
    await serve(['a1'])
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pick from a list' }),
    )
    await waitFor(() =>
      expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'DELETE')).toHaveLength(
        1,
      ),
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Stalls, row A, seat 1, Stalls',
      }),
    )

    expect(
      await screen.findByText(
        'Stalls, row A, seat 1 was just taken. Pick another.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('0 of 10')).toBeInTheDocument()
    // The map was out of date, so it loads again
    await waitFor(() =>
      expect(
        vi
          .mocked(apiFetch)
          .mock.calls.filter(([p]) => p === `/events/${EVENT_ID}/seats/`),
      ).toHaveLength(2),
    )
  })

  it('holds standing places the server picks, by quantity, and books the group', async () => {
    await serve()
    fireEvent.click(await screen.findByRole('button', { name: 'Map: Pit' }))
    await waitFor(() =>
      expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'DELETE')).toHaveLength(
        1,
      ),
    )
    const more = screen.getByRole('button', { name: 'One more' })
    fireEvent.click(more)
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    await within(tickets).findByText('Pit × 1')
    fireEvent.click(more)
    await within(tickets).findByText('Pit × 2')
    expect(
      calls(`/events/${EVENT_ID}/seat-holds/`, 'POST').map(
        ([, init]) => init?.body,
      ),
    ).toEqual([
      { section: 'Pit', quantity: 1 },
      { section: 'Pit', quantity: 1 },
    ])

    fireEvent.click(screen.getByRole('button', { name: 'One fewer' }))
    await within(tickets).findByText('Pit × 1')
    expect(calls(`/events/${EVENT_ID}/seat-holds/p2/`, 'DELETE')).toHaveLength(
      1,
    )

    fireEvent.click(
      within(tickets).getByRole('button', { name: /Continue to checkout/ }),
    )
    await waitFor(() =>
      expect(vi.mocked(apiFetch)).toHaveBeenCalledWith('/bookings/', {
        method: 'POST',
        body: { hold_id: 'h1' },
      }),
    )
    // Checkout books what's held; it holds nothing more
    expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'POST')).toHaveLength(2)
  })
})
