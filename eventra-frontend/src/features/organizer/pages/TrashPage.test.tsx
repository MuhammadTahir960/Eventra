import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/features/auth/auth-store'
import { ApiError, apiFetch, type RequestOptions } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import type { EventItem } from '@/features/events/types'
import { TrashPage } from './TrashPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const EVENT = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Old Jazz Night',
  status: 'cancelled',
  event_type: 'general',
  venue: null,
  category: null,
  start_datetime: '2026-10-01T18:00:00Z',
  end_datetime: '2026-10-01T21:00:00Z',
  postponed_from: null,
  is_active: false,
} as unknown as EventItem

const VENUE = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Old Town Hall',
  city: 'Riverside',
  country: 'GB',
  capacity: 250,
  updated_at: '2026-12-07T09:00:00Z',
}

function signInAs(role: 'admin' | 'organizer') {
  authStore.setSession(
    {
      id: 'u1',
      email: `${role}@example.com`,
      role,
      first_name: 'Test',
      last_name: 'User',
      full_name: 'Test User',
      gender: 'other',
      avatar: null,
    },
    'test-access',
    'test-refresh',
  )
}

function serve(
  respond: (path: string, options: RequestOptions) => unknown = () => undefined,
) {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    const answer = respond(path, options)
    if (answer instanceof Error) throw answer
    if (answer !== undefined) return answer
    if (path === '/events/' && options.query?.is_active === false)
      return page([EVENT])
    if (path === '/venues/' && options.query?.is_active === false)
      return page([VENUE])
    return page([])
  })
  renderPage(<TrashPage />)
}

// Phones (and jsdom) show the list first; opening an event shows its panel
async function openEvent() {
  fireEvent.click(await screen.findByRole('button', { name: 'Old Jazz Night' }))
}

describe('TrashPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    authStore.clear()
  })

  it('shows admins deleted venues, and restores one', async () => {
    signInAs('admin')
    serve()
    fireEvent.click(await screen.findByRole('button', { name: /Venues/ }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Old Town Hall' }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/venues/${VENUE.id}/restore/`, {
        method: 'POST',
      }),
    )
    // Signed in: only an admin's request sees the trash
    expect(apiFetch).toHaveBeenCalledWith('/venues/', {
      query: { include_inactive: true, is_active: false, page: 1 },
      signal: expect.any(AbortSignal),
    })
  })

  it('shows organizers no venues', async () => {
    signInAs('organizer')
    serve()
    expect(await screen.findByText('Old Jazz Night')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Venues/ }),
    ).not.toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith('/venues/', expect.anything())
  })

  it('lists deleted events without linking to their missing public page', async () => {
    serve()
    expect(await screen.findByText('Old Jazz Night')).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Old Jazz Night' }),
    ).not.toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(
      '/events/',
      expect.objectContaining({
        query: { include_inactive: true, is_active: false, page: 1 },
      }),
    )
  })

  it('restores an event', async () => {
    serve()
    await openEvent()
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT.id}/restore/`, {
        method: 'POST',
      }),
    )
  })

  it("shows the server's reason when an event can't be deleted forever", async () => {
    serve((_path, options) =>
      options.method === 'DELETE'
        ? new ApiError(409, 'Cannot permanently delete: still referenced.', {
            detail: 'Cannot permanently delete: still referenced.',
          })
        : undefined,
    )
    await openEvent()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete forever' }),
    )
    const confirm = screen.getAllByRole('button', { name: 'Delete forever' })
    fireEvent.click(confirm[confirm.length - 1])
    expect(
      await screen.findByText('Cannot permanently delete: still referenced.'),
    ).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT.id}/`, {
      method: 'DELETE',
      query: { hard: true },
    })
  })
})
