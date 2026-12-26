import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { AdminVenuePage } from './AdminVenuePage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const VENUE = {
  id: '99999999-9999-4999-8999-999999999999',
  name: 'The Lantern Theatre',
  address: '48 Quay Street',
  city: 'Riverside',
  country: 'GB',
  time_zone: 'Europe/London',
  capacity: 2,
  photo: null,
}
const LAYOUTS = [
  {
    id: 'l1',
    venue: VENUE.id,
    name: 'Concert',
    seat_total: 2,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
]

function serve(url: string, layouts: unknown[] = []) {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === '/venues/') return page([VENUE])
    if (path === `/venues/${VENUE.id}/layouts/`) return layouts
    if (path === '/countries/')
      return [{ code: 'GB', time_zones: ['Europe/London'], currency: 'GBP' }]
    return page([])
  })
  renderPage(<AdminVenuePage />, {
    url,
    path: url.startsWith('/admin/venues/new')
      ? '/admin/venues/new'
      : '/admin/venues/:id',
  })
}

describe('AdminVenuePage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('saves a new venue before its seat map can be reached', async () => {
    serve('/admin/venues/new?step=seats')

    expect(
      await screen.findByRole('button', {
        name: 'Save and continue to the seat map',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Seat map/ })).toBeDisabled()
  })

  it('saves the edited details, trimmed, leaving out an untouched photo', async () => {
    serve(`/admin/venues/${VENUE.id}`)
    fireEvent.change(await screen.findByDisplayValue('48 Quay Street'), {
      target: { value: ' 50 Quay Street ' },
    })
    fireEvent.submit(document.querySelector('#venue-details')!)

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/venues/${VENUE.id}/`, {
        method: 'PATCH',
        body: {
          name: 'The Lantern Theatre',
          address: '50 Quay Street',
          city: 'Riverside',
          country: 'GB',
          time_zone: 'Europe/London',
          capacity: '2',
        },
      }),
    )
  })

  it('says a venue without a seat map can’t hold events, and offers one', async () => {
    serve(`/admin/venues/${VENUE.id}?step=seats`)

    expect(
      await screen.findByText(/no seat map yet, so it can’t hold events/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Create and open the editor' }),
    ).toBeInTheDocument()
  })

  it('lists the seat maps, each with its editor', async () => {
    serve(`/admin/venues/${VENUE.id}?step=seats`, LAYOUTS)

    expect(
      await screen.findByRole('link', { name: 'Open the editor' }),
    ).toHaveAttribute('href', `/admin/venues/${VENUE.id}/layouts/l1`)
    expect(screen.getByText('2 places')).toBeInTheDocument()
  })

  it('finishes back on the venue', async () => {
    serve(`/admin/venues/${VENUE.id}?step=seats`, LAYOUTS)

    expect(await screen.findByRole('link', { name: 'Done' })).toHaveAttribute(
      'href',
      `/admin/venues?selected=${VENUE.id}`,
    )
  })

  it('offers to try again when the venues could not be loaded', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new ApiError(500, 'Server error.'))
    renderPage(<AdminVenuePage />, {
      url: `/admin/venues/${VENUE.id}`,
      path: '/admin/venues/:id',
    })

    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/No such/)).not.toBeInTheDocument()
  })

  it('says why a seat map could not be copied', async () => {
    serve(`/admin/venues/${VENUE.id}?step=seats`, LAYOUTS)
    const copy = await screen.findByRole('button', { name: 'Copy' })
    vi.mocked(apiFetch).mockRejectedValue(new ApiError(500, 'Server error.'))
    fireEvent.click(copy)

    expect(await screen.findByText('Server error.')).toBeInTheDocument()
  })

  it('says when the venue does not exist', async () => {
    serve('/admin/venues/12345678-1234-4123-8123-123456789012')

    expect(
      await screen.findByRole('heading', { name: 'No such venue.' }),
    ).toBeInTheDocument()
  })
})
