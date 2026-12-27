import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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
function serve(refuse: string[] = [], holdMs = 5 * 60_000, owned = 0) {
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
        expires_in: holdMs / 1000,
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
    if (path === '/tickets/')
      return {
        count: owned + 1,
        next: null,
        previous: null,
        results: [
          { id: 'other', event_id: 'another-event' },
          ...Array.from({ length: owned }, (_, i) => ({
            id: `t${i}`,
            event_id: EVENT_ID,
          })),
        ],
      }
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

// Picking is off until the holds from before are let go
const releasedOnEntry = () =>
  waitFor(() =>
    expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'DELETE')).toHaveLength(1),
  )

async function serveAndPickSeat1(refuse?: string[], holdMs?: number) {
  await serve(refuse, holdMs)
  fireEvent.click(await screen.findByRole('button', { name: 'List' }))
  await releasedOnEntry()
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Stalls, row A, seat 1, Stalls',
    }),
  )
}

// The same once the pick is held; returns the cart
async function serveWithSeat1Held(refuse?: string[], holdMs?: number) {
  await serveAndPickSeat1(refuse, holdMs)
  const tickets = screen.getByRole('region', { name: 'Your tickets' })
  await within(tickets).findByText('1 of 10')
  return tickets
}

// Answers a release (all holds, or one seat's) in place of the server
function onRelease(path: string, answer: () => Promise<unknown>) {
  const server = vi.mocked(apiFetch).getMockImplementation()!
  vi.mocked(apiFetch).mockImplementation((p, init) =>
    p === `/events/${EVENT_ID}/seat-holds/${path}` && init?.method === 'DELETE'
      ? answer()
      : server(p, init),
  )
}

describe('SeatsPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    FakeSocket.last = undefined
  })

  it('holds a seat when it is picked and lets it go when it is picked again', async () => {
    await serve()
    fireEvent.click(await screen.findByRole('button', { name: 'List' }))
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
    await releasedOnEntry()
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
    onRelease('', () =>
      Promise.reject(new ApiError(503, 'Service unavailable')),
    )
    await opened
    fireEvent.click(await screen.findByRole('button', { name: 'List' }))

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

  it('picks standing places in the list too, on the area’s own tile', async () => {
    await serve()
    fireEvent.click(await screen.findByRole('button', { name: 'List' }))
    await releasedOnEntry()
    expect(
      screen.getByRole('button', { name: /^Stalls 1 left/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    const pit = screen.getByRole('group', { name: 'Pit places' })
    fireEvent.click(within(pit).getByRole('button', { name: 'One more' }))
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    await within(tickets).findByText('Pit × 1')
    expect(
      calls(`/events/${EVENT_ID}/seat-holds/`, 'POST')[0][1]?.body,
    ).toEqual({ section: 'Pit', quantity: 1 })
  })

  it('keeps a seat’s button on while its hold is on the way', async () => {
    await serve()
    fireEvent.click(await screen.findByRole('button', { name: 'List' }))
    await releasedOnEntry()
    const server = vi.mocked(apiFetch).getMockImplementation()!
    vi.mocked(apiFetch).mockImplementation((p, init) =>
      init?.method === 'POST' ? new Promise(() => {}) : server(p, init),
    )
    const name = 'Stalls, row A, seat 1, Stalls'
    fireEvent.click(await screen.findByRole('button', { name }))
    await act(async () =>
      FakeSocket.last!.send(seatItem('a1', { status: 'held' })),
    )
    expect(screen.getByRole('button', { name })).toBeEnabled()
  })

  it('says when held places are lost, over an older message', async () => {
    const tickets = await serveWithSeat1Held(['p1'])
    // An older message: the standing place asked for next was taken
    fireEvent.click(screen.getByRole('button', { name: 'Map' }))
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
    expect(calls(`/events/${EVENT_ID}/seat-holds/a1/`, 'DELETE')).toHaveLength(
      1,
    )

    // Another buyer takes it: held again, but not for this one
    FakeSocket.last!.send(seatItem('a1', { status: 'held' }))
    await screen.findByText('0 of 10')
    expect(
      within(tickets).queryByText('Stalls, row A, seat 1'),
    ).not.toBeInTheDocument()
  })

  it('empties the cart when the hold’s time is up', async () => {
    const tickets = await serveWithSeat1Held([], 300)

    expect(
      await within(tickets).findByText(
        'Stalls, row A, seat 1 is no longer held for you.',
      ),
    ).toBeInTheDocument()
    expect(within(tickets).getByText('0 of 10')).toBeInTheDocument()
  })

  it('waits for a lost seat’s release before it can be picked again', async () => {
    const tickets = await serveWithSeat1Held()
    onRelease('a1/', () => new Promise(() => {}))
    FakeSocket.last!.send(seatItem('a1', { status: 'available' }))
    await within(tickets).findByText('0 of 10')

    // Picked now, the release still on its way could undo the new hold
    fireEvent.click(
      screen.getByRole('button', { name: 'Stalls, row A, seat 1, Stalls' }),
    )
    expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'POST')).toHaveLength(1)
  })

  it('keeps a seat in the cart when it could not be let go', async () => {
    const tickets = await serveWithSeat1Held()
    onRelease('a1/', () => Promise.reject(new ApiError(503, 'Unavailable')))

    fireEvent.click(within(tickets).getByRole('button', { name: /^Remove / }))

    await within(tickets).findByText(
      'Some seats could not be released. Try again.',
    )
    expect(within(tickets).getByText('1 of 10')).toBeInTheDocument()
  })

  it('shows a seat another buyer books right after it is let go as taken', async () => {
    const tickets = await serveWithSeat1Held()
    let answer: () => void = () => {}
    onRelease(
      'a1/',
      () => new Promise<void>((resolve) => (answer = () => resolve())),
    )

    fireEvent.click(within(tickets).getByRole('button', { name: /^Remove / }))
    FakeSocket.last!.send(seatItem('a1', { status: 'booked' }))
    await act(async () => answer())

    expect(
      screen.getByRole('button', {
        name: 'Stalls, row A, seat 1, Stalls, taken',
      }),
    ).toBeInTheDocument()
  })

  it('counts the tickets the buyer already has towards the limit', async () => {
    await serve([], undefined, 9)
    fireEvent.click(await screen.findByRole('button', { name: 'List' }))
    await releasedOnEntry()
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    await within(tickets).findByText('0 of 1')
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Stalls, row A, seat 1, Stalls',
      }),
    )
    await within(tickets).findByText('1 of 1')

    // The limit is reached, so the page says why and asks for no more
    fireEvent.click(screen.getByRole('button', { name: 'Map' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Map: Pit' }))
    fireEvent.click(screen.getByRole('button', { name: 'One more' }))
    expect(
      within(tickets).getByText(
        'This event allows 10 tickets per person, and you already have 9.',
      ),
    ).toBeInTheDocument()
    expect(calls(`/events/${EVENT_ID}/seat-holds/`, 'POST')).toHaveLength(1)
  })

  it('says so when a picked seat was just taken', async () => {
    await serveAndPickSeat1(['a1'])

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

  it('keeps the seats on the page when a refresh fails', async () => {
    await serveAndPickSeat1(['a1'])
    const server = vi.mocked(apiFetch).getMockImplementation()!
    await screen.findByText(/was just taken/)
    let refreshes = 0
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path !== `/events/${EVENT_ID}/seats/`) return server(path, init)
      refreshes += 1
      throw new ApiError(500, 'Server error.')
    })
    // Picking a taken seat loads the seats again
    fireEvent.click(
      screen.getByRole('button', { name: 'Stalls, row A, seat 1, Stalls' }),
    )
    await waitFor(() => expect(refreshes).toBeGreaterThan(0))
    await act(async () => {})

    expect(
      screen.getByRole('button', { name: 'Stalls, row A, seat 1, Stalls' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Server error.')).not.toBeInTheDocument()
  })

  it.each([
    [404, 'No matching hold found for this hold_id.', /Your hold has ended/],
    [409, 'This hold has already expired.', /Your hold has ended/],
    [409, 'This event is no longer available.', /no longer available/],
  ])(
    'explains a checkout the server refuses (%i, %s)',
    async (status, detail, text) => {
      const tickets = await serveWithSeat1Held()
      const server = vi.mocked(apiFetch).getMockImplementation()!
      vi.mocked(apiFetch).mockImplementation(async (path, init) => {
        if (path === '/bookings/') throw new ApiError(status, detail)
        return server(path, init)
      })
      fireEvent.click(
        within(tickets).getByRole('button', { name: /Continue to checkout/ }),
      )

      expect(await within(tickets).findByText(text)).toBeInTheDocument()
    },
  )

  it('holds standing places the server picks, by quantity, and books the group', async () => {
    await serve()
    fireEvent.click(await screen.findByRole('button', { name: 'Map: Pit' }))
    await releasedOnEntry()
    const more = screen.getByRole('button', { name: 'One more' })
    fireEvent.click(more)
    const tickets = screen.getByRole('region', { name: 'Your tickets' })
    await within(tickets).findByText('Pit × 1')
    fireEvent.click(more)
    await within(tickets).findByText('Pit × 2')
    // Another buyer has the third and last place
    expect(more).toBeDisabled()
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
