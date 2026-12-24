import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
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
  photo: null,
}

function serve(venues: unknown[], trash: () => unknown = () => undefined) {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    if (options.method === 'DELETE') return trash()
    return path === '/venues/' ? page(venues) : []
  })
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

  it("moves a venue to the trash, and shows the server's reason when it can't", async () => {
    const reason =
      "This venue has 2 events that haven't finished, so it can't go to the trash yet."
    serve([VENUE], () => {
      throw new ApiError(409, reason, { detail: reason })
    })
    fireEvent.click(
      await screen.findByRole('button', { name: 'The Lantern Theatre' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Move to trash' }))
    const dialog = within(await screen.findByRole('alertdialog'))
    fireEvent.click(dialog.getByRole('button', { name: 'Move to trash' }))

    expect(await dialog.findByText(reason)).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(`/venues/${VENUE.id}/`, {
      method: 'DELETE',
    })
  })

  it('says when there are no venues', async () => {
    serve([])
    expect(
      await screen.findByRole('heading', { name: 'No venues yet.' }),
    ).toBeInTheDocument()
  })
})
