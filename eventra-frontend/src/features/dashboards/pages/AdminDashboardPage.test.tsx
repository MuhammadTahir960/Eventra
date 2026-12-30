import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { authStore } from '@/features/auth/auth-store'
import { page, renderPage, signIn } from '@/test/render-page'
import type { AdminDashboard } from '../api'
import { AdminDashboardPage } from './AdminDashboardPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const QUIET: AdminDashboard = {
  attention: {
    in_review: 0,
    oldest_in_review: null,
    review_urgent: [],
    failed_refunds: [],
    payouts_ready: [],
    payment_problems: 0,
    venue_requests: 0,
    oldest_venue_request: null,
  },
  tickets: { sold: 7, free: 0, events: 2, attended: 0, attended_percent: null },
  money: [],
  upcoming: [],
  daily_tickets: [],
  locations: [],
  events_by_status: { approved: 7 },
  users_by_role: { attendee: 1, organizer: 1, admin: 2 },
  joined_recently: 0,
  recent_actions: [],
}

function serve(dashboard: AdminDashboard) {
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path === '/admin/dashboard/' ? dashboard : page([]),
  )
  renderPage(<AdminDashboardPage />)
}

describe('AdminDashboardPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('counts people with the right word for one or many', async () => {
    serve(QUIET)
    await screen.findByText('Eventra, all time')

    expect(screen.getByText('attendee')).toBeInTheDocument()
    expect(screen.getByText('organizer')).toBeInTheDocument()
    expect(screen.getByText('admins')).toBeInTheDocument()
  })

  it('lists what needs action and retries failed refunds', async () => {
    serve({
      ...QUIET,
      attention: {
        ...QUIET.attention,
        in_review: 2,
        oldest_in_review: '2026-11-29T10:00:00Z',
        failed_refunds: [
          {
            event_id: 'e5',
            title: 'Winter Gala',
            refunds: 3,
            amount: '90.00',
            currency: 'gbp',
          },
        ],
      },
    })

    expect(await screen.findByText('2 in review')).toBeInTheDocument()
    expect(screen.getByText('3 failed refunds')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'mark it as paid' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('/refund/?status__exact=failed'),
    )
    expect(screen.getByText(/£90.00/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry refunds' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/admin/events/e5/retry-refunds/', {
        method: 'POST',
      }),
    )
  })

  it('gives a demo admin no links to Django admin', async () => {
    signIn({ role: 'admin', is_demo: true })
    serve({
      ...QUIET,
      attention: { ...QUIET.attention, payment_problems: 1 },
    })
    await screen.findByText('1 payment problem')
    expect(screen.queryByRole('link', { name: /Django admin/ })).toBeNull()
    authStore.clear()
  })
})
