import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/features/auth/auth-store'
import { apiFetch } from '@/lib/api-client'
import { toLocalInput } from '@/lib/format'
import { page, renderPage, signIn } from '@/test/render-page'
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
    { name: 'Stalls', price: '3000.00', sold: 45, kept: 42, capacity: 108 },
    { name: 'Standing', price: '0.00', sold: 64, kept: 64, capacity: 200 },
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
    if (path === '/countries/')
      return [
        {
          code: 'GB',
          time_zones: ['Europe/London'],
          currency: 'gbp',
          min_price: '1.00',
          max_price: '10000.00',
        },
      ]
    if (path === `/events/${EVENT.id}/ticket-tiers/`) return TIERS
    if (path === `/events/${EVENT.id}/ticket-tiers/t1/`)
      return { ...TIERS[0], ...(options.body as object) }
    if (path === `/events/${EVENT.id}/sales/`) return SALES
    return page([])
  })
  return renderPage(<EditEventPage />, {
    url: `/organizer/events/${EVENT.id}`,
    path: '/organizer/events/:id',
  })
}

describe('EditEventPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    authStore.clear()
  })

  it('shows another organizer’s event as not found', async () => {
    signIn({ id: 'org-2', role: 'organizer' })
    serve({ ...EVENT, organizer: 'org-1' })

    expect(
      await screen.findByRole('heading', { name: /No such/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText('The Glass Orchard')).not.toBeInTheDocument()
  })

  it('takes an admin back to their own events page', async () => {
    signIn({ id: 'org-1', role: 'admin' })
    serve({ ...EVENT, organizer: 'org-1' })

    expect(
      await screen.findByRole('link', { name: 'Back to events' }),
    ).toHaveAttribute('href', '/admin/events')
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
    // The save's answer has no price or sold-out state, so the event is read again
    await waitFor(() => {
      const calls = vi.mocked(apiFetch).mock.calls
      const reads = calls.filter(([path]) => path === `/events/${EVENT.id}/`)
      expect(reads.at(-1)?.[1]?.method).toBeUndefined()
    })
    expect(
      await screen.findByText(
        'Saved. The event is back with an admin for approval.',
      ),
    ).toBeInTheDocument()
  })

  it('keeps a date changed elsewhere, and sends only what was typed', async () => {
    const { client } = serve()
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'New title' },
    })
    // Postponed in another tab, then read again here
    act(() =>
      client.setQueryData(['events', 'detail', EVENT.id], {
        ...EVENT,
        start_datetime: '2027-01-08T13:00:00Z',
        end_datetime: '2027-01-08T15:00:00Z',
      }),
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Starts')).toHaveValue('2027-01-08T13:00'),
    )
    expect(screen.getByLabelText('Title')).toHaveValue('New title')

    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Save and send for review' }),
    )
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT.id}/`, {
        method: 'PATCH',
        body: { title: 'New title' },
      }),
    )
  })

  it('asks before unsaved changes are lost', async () => {
    const { router } = serve()
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'Half typed' },
    })

    act(() => void router.navigate('/organizer'))
    fireEvent.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(screen.getByLabelText('Title')).toHaveValue('Half typed')

    act(() => void router.navigate('/organizer'))
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/organizer'),
    )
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

  it('previews a new photo, warns about re-approval, and sends only it', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: () => 'blob:new-photo',
        revokeObjectURL: () => {},
      }),
    )
    serve({ ...EVENT, photo: 'https://media.example/old.webp' })
    expect(await screen.findByAltText('Photo preview')).toHaveAttribute(
      'src',
      'https://media.example/old.webp',
    )

    const photo = new File(['x'], 'night.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('Photo (optional)'), {
      target: { files: [photo] },
    })
    expect(screen.getByAltText('Photo preview')).toHaveAttribute(
      'src',
      'blob:new-photo',
    )
    expect(screen.getByText(/the event back to an admin/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(screen.getByText('→ night.jpg')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Save and send for review' }),
    )
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT.id}/`, {
        method: 'PATCH',
        body: { photo },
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

  it('checks a new start against the clock at the venue', async () => {
    // 14 hours ahead of UTC, so 20 hours away reads as more by most clocks
    const zone = 'Pacific/Kiritimati'
    const inHours = (hours: number) =>
      toLocalInput(new Date(Date.now() + hours * 3_600_000).toISOString(), zone)
    serve({ ...EVENT, time_zone: zone })
    fireEvent.change(await screen.findByLabelText('Starts'), {
      target: { value: inHours(20) },
    })
    fireEvent.change(screen.getByLabelText('Ends'), {
      target: { value: inHours(22) },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(
      screen.getByText(/must start at least 24 hours from now/),
    ).toBeInTheDocument()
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

  it('refuses a price outside the currency’s range before sending anything', async () => {
    serve({ ...EVENT, venue: { country: 'GB' } })
    fireEvent.change(await screen.findByLabelText('Stalls price'), {
      target: { value: '0.50' },
    })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(
      screen.getByText('Enter 0 for free, or from 1 to 10,000 GBP.'),
    ).toBeInTheDocument()
  })

  it('refuses a price it can’t read before sending anything', async () => {
    serve()
    fireEvent.change(await screen.findByLabelText('Stalls price'), {
      target: { value: '25,00' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(
      screen.getByText('Enter a price, like 25 or 25.50.'),
    ).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('ticket-tiers/t1/'),
      expect.anything(),
    )
  })
})
