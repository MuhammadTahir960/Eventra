import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { seatKey, type SeatPlace } from '@/features/seating/map/core'
import type { EventSeat } from '@/features/seating/types'
import { renderPage, seatItem } from '@/test/render-page'
import { SeatClosing } from './SeatClosing'

const place = (n: number): SeatPlace => ({
  key: seatKey('Stalls', 'A', n),
  section: 'Stalls',
  row: 'A',
  n,
  x: 0,
  y: 0,
  r: 1,
})

// jsdom has no canvas: the map stands in as a button per seat it can click
vi.mock('@/features/seating/map/VenueMap', () => ({
  default: ({ onSeat }: { onSeat?: (place: SeatPlace) => void }) => (
    <div>
      <button type="button" onClick={() => onSeat?.(place(1))}>
        Map: seat 1
      </button>
      <button type="button" onClick={() => onSeat?.(place(2))}>
        Map: seat 2
      </button>
    </div>
  ),
}))
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const EVENT_ID = '66666666-6666-4666-8666-666666666666'

function serve() {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    if (path === `/events/${EVENT_ID}/seats/`)
      return {
        layout: { name: 'Standard', elements: [] },
        closed_sections: [],
        seats: [
          seatItem('s1', { seat_number: 1, status: 'available' }),
          seatItem('s2', { seat_number: 2, status: 'booked' }),
        ],
      }
    if (path === `/events/${EVENT_ID}/seats/s1/`)
      return seatItem('s1', {
        status: (options.body as { status: EventSeat['status'] }).status,
      })
    return undefined
  })
  renderPage(<SeatClosing eventId={EVENT_ID} currency="gbp" />)
}

describe('SeatClosing', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('closes a seat only in closing mode, and saves it at once', async () => {
    serve()
    // Not closing yet: a click on the map changes nothing
    fireEvent.click(await screen.findByRole('button', { name: 'Map: seat 1' }))
    expect(apiFetch).not.toHaveBeenCalledWith(
      `/events/${EVENT_ID}/seats/s1/`,
      expect.anything(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close seats' }))
    fireEvent.click(screen.getByRole('button', { name: 'Map: seat 1' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT_ID}/seats/s1/`, {
        method: 'PATCH',
        body: { status: 'closed' },
      }),
    )
    expect(
      await screen.findByText('Stalls, row A, seat 1 closed.'),
    ).toBeInTheDocument()
  })

  it('says why a sold seat can’t be closed, without asking the server', async () => {
    serve()
    fireEvent.click(await screen.findByRole('button', { name: 'Close seats' }))
    fireEvent.click(screen.getByRole('button', { name: 'Map: seat 2' }))
    expect(
      screen.getByText('Stalls, row A, seat 2 is sold, so it can’t be closed.'),
    ).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith(
      `/events/${EVENT_ID}/seats/s2/`,
      expect.anything(),
    )
  })
})
