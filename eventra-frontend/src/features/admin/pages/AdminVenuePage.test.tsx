import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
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
  layout_shape: 'semicircle',
  photo: null,
}
const SEATS = [
  { id: 's1', section: 'Stalls', row_label: 'A', seat_number: 1 },
  { id: 's2', section: 'Stalls', row_label: 'A', seat_number: 2 },
]

function serve(url: string, seats: unknown[] = []) {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === '/venues/') return page([VENUE])
    if (path === `/venues/${VENUE.id}/seats/`) return seats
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

  it('offers to create the seat map of a venue that has none', async () => {
    serve(`/admin/venues/${VENUE.id}?step=seats`)

    expect(
      await screen.findByRole('button', { name: 'Create seat map' }),
    ).toBeInTheDocument()
  })

  it('finishes back on the venue once it has seats', async () => {
    serve(`/admin/venues/${VENUE.id}?step=seats`, SEATS)

    expect(await screen.findByRole('link', { name: 'Done' })).toHaveAttribute(
      'href',
      `/admin/venues?selected=${VENUE.id}`,
    )
  })

  it('says when the venue does not exist', async () => {
    serve('/admin/venues/12345678-1234-4123-8123-123456789012')

    expect(
      await screen.findByText(/This venue could not be found/),
    ).toBeInTheDocument()
  })
})
