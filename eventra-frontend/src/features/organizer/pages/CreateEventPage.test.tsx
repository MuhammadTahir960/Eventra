import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { CreateEventPage } from './CreateEventPage'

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
  layout_shape: 'semicircle',
  photo: null,
}
const SEATS = [
  { id: 's1', section: 'Stalls', row_label: 'A', seat_number: 1 },
  { id: 's2', section: 'Stalls', row_label: 'A', seat_number: 2 },
]

function serve() {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === '/venues/') return page([VENUE])
    if (path === `/venues/${VENUE.id}/seats/`) return SEATS
    if (path === '/countries/')
      return [{ code: 'GB', time_zones: ['Europe/London'], currency: 'GBP' }]
    return page([])
  })
  renderPage(<CreateEventPage />)
}

describe('CreateEventPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('needs a venue with seats before the details', async () => {
    serve()
    const next = await screen.findByRole('button', {
      name: 'Continue to details',
    })
    expect(next).toBeDisabled()

    fireEvent.click(
      await screen.findByRole('button', { name: /The Lantern Theatre/ }),
    )
    await waitFor(() => expect(next).toBeEnabled())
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
    expect(screen.queryByText('Price each section')).not.toBeInTheDocument()
  })
})
