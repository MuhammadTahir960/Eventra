import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { EditEventPage } from './EditEventPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const EVENT = {
  id: '44444444-4444-4444-8444-444444444444',
  title: 'The Glass Orchard',
  description: 'Chamber pop.',
  status: 'approved',
  event_type: 'general',
  category: null,
  venue: null,
  start_datetime: '2026-12-04T13:00:00Z',
  end_datetime: '2026-12-04T15:00:00Z',
  time_zone: 'Europe/London',
  max_tickets_per_buyer: 8,
}

const CATEGORIES = [
  { id: 'c1', name: 'Music', sort_order: 1, admin_only: false },
  { id: 'c2', name: 'Theatre', sort_order: 2, admin_only: false },
]

function serve(event: object = EVENT) {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    if (path === `/events/${EVENT.id}/`)
      return options.method === 'PATCH'
        ? { ...event, ...(options.body as object), status: 'pending_approval' }
        : event
    if (path === '/categories/') return page(CATEGORIES)
    return page([])
  })
  renderPage(<EditEventPage />, {
    url: `/organizer/events/${EVENT.id}`,
    path: '/organizer/events/:id',
  })
}

describe('EditEventPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('reviews what changes, warns about re-approval, and sends only that', async () => {
    serve()
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'The Glass Orchard, encore' },
    })
    expect(screen.getByText(/sends the event back to an admin/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(screen.getByText('Check what changes')).toBeInTheDocument()
    expect(screen.getByText(/The Glass Orchard, encore/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT.id}/`, {
        method: 'PATCH',
        body: { title: 'The Glass Orchard, encore' },
      }),
    )
    expect(
      await screen.findByText(
        'Saved. The event is back with an admin for approval.',
      ),
    ).toBeInTheDocument()
  })

  it('starts on the event’s category and sends a new one as an id', async () => {
    // Events read their category back whole; the edit sends only its id
    serve({ ...EVENT, category: CATEGORIES[0] })
    const picker = await screen.findByLabelText('Category')
    await waitFor(() => expect(picker).toHaveValue('c1'))

    fireEvent.change(picker, { target: { value: 'c2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(screen.getByText('Music')).toBeInTheDocument()
    expect(screen.getByText('→ Theatre')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT.id}/`, {
        method: 'PATCH',
        body: { category: 'c2' },
      }),
    )
  })

  it('checks only what the edit changes, with the shared event rules', async () => {
    serve()
    // The start (already past) and the empty category aren't sent, so they pass
    fireEvent.change(await screen.findByLabelText('Ends'), {
      target: { value: '2026-12-04T12:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(
      screen.getByText('The end time must be after the start.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Choose a category.')).not.toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith(
      `/events/${EVENT.id}/`,
      expect.objectContaining({ method: 'PATCH' }),
    )
  })
})
