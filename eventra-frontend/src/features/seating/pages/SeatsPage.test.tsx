import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { eventItem, renderPage } from '@/test/render-page'
import type { Section } from '../map/core'
import type { EventSeat } from '../types'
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
vi.mock('../hooks', async (importOriginal) => {
  const real = await importOriginal<typeof import('../hooks')>()
  const { useQuery } = await import('@tanstack/react-query')
  const { seatingApi } = await import('../api')
  return {
    ...real,
    // The socket isn't under test: plain REST loading
    useLiveSeats: (eventId: string | undefined) => ({
      seats: useQuery({
        queryKey: ['seats', eventId],
        queryFn: () => seatingApi.getSeats(eventId ?? ''),
        enabled: Boolean(eventId),
      }),
      connection: 'live' as const,
    }),
  }
})

const EVENT_ID = '55555555-5555-4555-8555-555555555555'
const seat = (id: string, extra: Partial<EventSeat>): EventSeat => ({
  id,
  section: 'Stalls',
  row_label: 'A',
  seat_number: 1,
  standing: false,
  ticket_tier: 't1',
  tier_name: 'Stalls',
  price: '40.00',
  status: 'available',
  ...extra,
})
const SEATS = [
  seat('a1', {}),
  seat('a2', { seat_number: 2, status: 'booked' }),
  seat('a3', { seat_number: 3, status: 'closed' }),
  seat('p1', {
    section: 'Pit',
    row_label: '',
    standing: true,
    ticket_tier: 't2',
    tier_name: 'Pit',
    price: '25.00',
  }),
  seat('p2', {
    section: 'Pit',
    row_label: '',
    seat_number: 2,
    standing: true,
    ticket_tier: 't2',
    tier_name: 'Pit',
    price: '25.00',
  }),
  seat('p3', {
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

function serve() {
  vi.mocked(apiFetch).mockImplementation(async (path, init) => {
    if (path === `/events/${EVENT_ID}/`)
      return eventItem(EVENT_ID, 'Desert Lights Live', {
        slug: 'desert-lights',
        currency: 'aed',
        max_tickets_per_buyer: 10,
      })
    if (path === `/events/${EVENT_ID}/seats/`) return MAP
    if (path.endsWith('/seat-holds/'))
      return {
        hold_id: 'h1',
        expires_at: '',
        seats: SEATS.filter((s) =>
          (init!.body as { seat_ids: string[] }).seat_ids.includes(s.id),
        ),
      }
    if (path === '/bookings/') return { id: 'b1' }
    return undefined
  })
  renderPage(<SeatsPage />, {
    url: `/events/${EVENT_ID}/seats`,
    path: '/events/:id/seats',
  })
}

describe('SeatsPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('picks seats from the list, and never a taken one', async () => {
    serve()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pick from a list' }),
    )
    const taken = screen.getByRole('button', {
      name: 'Stalls, row A, seat 2, Stalls, taken',
    })
    expect(taken).toBeDisabled()
    // A seat the organizer closed isn't sold, so it isn't called taken
    expect(
      screen.getByRole('button', {
        name: 'Stalls, row A, seat 3, Stalls, not on sale',
      }),
    ).toBeDisabled()

    fireEvent.click(
      screen.getByRole('button', { name: 'Stalls, row A, seat 1, Stalls' }),
    )
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    expect(
      within(tickets).getByText('Stalls, row A, seat 1'),
    ).toBeInTheDocument()
    expect(within(tickets).getByText('1 of 10')).toBeInTheDocument()
  })

  it('sells a standing area by quantity and holds that many free spots', async () => {
    serve()
    fireEvent.click(await screen.findByRole('button', { name: 'Map: Pit' }))
    const more = screen.getByRole('button', { name: 'One more' })
    // Two spots are free (one is held), so a third press stops at two
    fireEvent.click(more)
    fireEvent.click(more)
    fireEvent.click(more)
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    expect(within(tickets).getByText('Pit × 2')).toBeInTheDocument()

    fireEvent.click(
      within(tickets).getByRole('button', { name: /Continue to checkout/ }),
    )
    await waitFor(() =>
      expect(vi.mocked(apiFetch)).toHaveBeenCalledWith(
        `/events/${EVENT_ID}/seat-holds/`,
        {
          method: 'POST',
          body: { seat_ids: ['p1', 'p2'] },
        },
      ),
    )
  })
})
