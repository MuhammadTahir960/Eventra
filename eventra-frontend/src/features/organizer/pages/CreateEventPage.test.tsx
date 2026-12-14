import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { CreateEventPage } from './CreateEventPage'

// jsdom has no canvas; the map itself is tested through its core
vi.mock('@/features/seating/map/VenueMap', () => ({
  default: ({ label }: { label: string }) => (
    <div role="img" aria-label={label} />
  ),
}))
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const VENUE = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'The Lantern Theatre',
  address: '48 Quay Street',
  city: 'Riverside',
  country: 'GB',
  time_zone: 'Europe/London',
  capacity: 2,
  photo: null,
}
const LAYOUT = {
  id: '44444444-4444-4444-8444-444444444444',
  venue: VENUE.id,
  name: 'Theatre',
  seat_total: 2,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  layout: {
    elements: [
      {
        id: 'e1',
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
    ],
  },
}

function serve() {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === '/venues/') return page([VENUE])
    if (path === `/venues/${VENUE.id}/layouts/`) return [LAYOUT]
    if (path === `/venues/${VENUE.id}/layouts/${LAYOUT.id}/`) return LAYOUT
    if (path === '/countries/')
      return [{ code: 'GB', time_zones: ['Europe/London'], currency: 'GBP' }]
    return page([])
  })
  renderPage(<CreateEventPage />)
}

describe('CreateEventPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('needs a venue with a seat map before the details', async () => {
    serve()
    const next = await screen.findByRole('button', {
      name: 'Continue to details',
    })
    expect(next).toBeDisabled()

    fireEvent.click(
      await screen.findByRole('button', { name: /The Lantern Theatre/ }),
    )
    await waitFor(() => expect(next).toBeEnabled())
    expect(
      screen.getByRole('button', { name: /Theatre\s*2 places/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      await screen.findByRole('img', { name: 'Seat map: Theatre' }),
    ).toBeInTheDocument()
  })

  it('stays on a step until its own fields are filled in', async () => {
    serve()
    fireEvent.click(
      await screen.findByRole('button', { name: /The Lantern Theatre/ }),
    )
    const next = screen.getByRole('button', { name: 'Continue to details' })
    await waitFor(() => expect(next).toBeEnabled())
    fireEvent.click(next)
    expect(screen.getByText('What is it, and when?')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue to ticket tiers' }),
    )
    expect(await screen.findAllByText('Enter a title.')).not.toHaveLength(0)
    // Still on Details: the tiers step only opens once these are fixed
    expect(screen.getByText('What is it, and when?')).toBeInTheDocument()
    expect(screen.queryByText('Prices and seats')).not.toBeInTheDocument()
  })
})
