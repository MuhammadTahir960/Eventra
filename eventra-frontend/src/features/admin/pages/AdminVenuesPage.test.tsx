import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { AdminVenuesPage } from './AdminVenuesPage'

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
  capacity: 168,
  layout_shape: 'semicircle',
  photo: null,
}

function serve(venues: unknown[]) {
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path === '/venues/' ? page(venues) : [],
  )
  renderPage(<AdminVenuesPage />)
}

describe('AdminVenuesPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('opens a venue with its details and a way to edit it', async () => {
    serve([VENUE])
    fireEvent.click(
      await screen.findByRole('button', { name: 'The Lantern Theatre' }),
    )

    const panel = within(screen.getByRole('complementary', { name: 'Venue' }))
    expect(panel.getByText('Riverside, United Kingdom')).toBeInTheDocument()
    expect(panel.getByText('No photo yet')).toBeInTheDocument()
    expect(panel.getByRole('link', { name: 'Edit venue' })).toHaveAttribute(
      'href',
      `/admin/venues/${VENUE.id}`,
    )
  })

  it('says when there are no venues', async () => {
    serve([])
    expect(await screen.findByText('No venues yet')).toBeInTheDocument()
  })
})
