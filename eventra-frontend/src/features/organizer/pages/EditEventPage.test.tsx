import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/features/auth/auth-store'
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
  currency: 'gbp',
  max_tickets_per_buyer: 8,
}

const TIERS = [
  {
    id: 't1',
    event: EVENT.id,
    name: 'Stalls',
    price: '3000.00',
    created_at: '2026-11-01T00:00:00Z',
  },
  {
    id: 't2',
    event: EVENT.id,
    name: 'Standing',
    price: '0.00',
    created_at: '2026-11-01T00:00:00Z',
  },
]
const SALES = {
  tiers: [
    { name: 'Stalls', price: '3000.00', sold: 42, capacity: 108 },
    { name: 'Standing', price: '0.00', sold: 64, capacity: 200 },
  ],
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
    if (path === `/events/${EVENT.id}/ticket-tiers/`) return TIERS
    if (path === `/events/${EVENT.id}/ticket-tiers/t1/`)
      return { ...TIERS[0], ...(options.body as object) }
    if (path === `/events/${EVENT.id}/sales/`) return SALES
    return page([])
  })
  renderPage(<EditEventPage />, {
    url: `/organizer/events/${EVENT.id}`,
    path: '/organizer/events/:id',
  })
}

const signInAsOrganizer = (id: string) =>
  authStore.setSession(
    {
      id,
      email: 'omar@example.com',
      role: 'organizer',
      first_name: 'Omar',
      last_name: 'Organizer',
      full_name: 'Omar Organizer',
      gender: '',
      avatar: null,
    },
    'test-access',
    'test-refresh',
  )

describe('EditEventPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    authStore.clear()
  })

  it('shows another organizer’s event as not found', async () => {
    signInAsOrganizer('org-2')
    serve({ ...EVENT, organizer: 'org-1' })

    expect(
      await screen.findByText('This event could not be found.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('The Glass Orchard')).not.toBeInTheDocument()
  })

  it('reviews what changes, warns about re-approval, and sends only that', async () => {
    serve()
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'The Glass Orchard, encore' },
    })
    expect(screen.getByText(/sends the event back to an admin/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(screen.getByText('Check what changes')).toBeInTheDocument()
    expect(screen.getByText(/The Glass Orchard, encore/)).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Save and send for review' }),
    )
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

    fireEvent.click(
      screen.getByRole('button', { name: 'Save and send for review' }),
    )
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

  it('lowers a price, says who gets money back, and sends only the price', async () => {
    serve()
    const price = await screen.findByLabelText('Stalls price')
    fireEvent.change(price, { target: { value: '2500' } })
    expect(
      screen.getByText(/up to £500\.00 on each of the 42 tickets sold/),
    ).toBeInTheDocument()
    // A free tier stays free: no field to change it
    expect(screen.queryByLabelText('Standing price')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(screen.getByText('Stalls price')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Save and send for review' }),
    )
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(
        `/events/${EVENT.id}/ticket-tiers/t1/`,
        { method: 'PATCH', body: { price: '2500.00' } },
      ),
    )
    // Only the price changed, so the event itself isn't patched
    expect(apiFetch).not.toHaveBeenCalledWith(
      `/events/${EVENT.id}/`,
      expect.objectContaining({ method: 'PATCH' }),
    )
  })

  it('refuses a price it can’t read before sending anything', async () => {
    serve()
    fireEvent.change(await screen.findByLabelText('Stalls price'), {
      target: { value: '25,00' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(
      screen.getByText('Enter an amount, like 2500 or 2500.50.'),
    ).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('ticket-tiers/t1/'),
      expect.anything(),
    )
  })
})
