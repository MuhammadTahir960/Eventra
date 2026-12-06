import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import type { OrganizerDashboard } from '../api'
import { OrganizerDashboardPage } from './OrganizerDashboardPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const EMPTY: OrganizerDashboard = {
  attention: {
    sent_back: 0,
    starting_soon: [],
    payouts_ready: [],
  },
  tickets: { sold: 0, free: 0, events: 0, attended: 0, attended_percent: null },
  money: [],
  latest_sales: [],
  upcoming: [],
  daily_tickets: [],
  locations: [],
}

function serve(dashboard: OrganizerDashboard) {
  vi.mocked(apiFetch).mockImplementation(async (path: string) =>
    path === '/organizer/dashboard/' ? dashboard : page([]),
  )
  renderPage(<OrganizerDashboardPage />)
}

describe('OrganizerDashboardPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('greets a new organizer instead of showing zeros', async () => {
    serve(EMPTY)

    expect(await screen.findByText('Let’s change that.')).toBeInTheDocument()
    expect(screen.queryByText('tickets sold')).not.toBeInTheDocument()
  })

  it('shows money per currency and what needs doing', async () => {
    serve({
      ...EMPTY,
      attention: {
        ...EMPTY.attention,
        sent_back: 34,
        payouts_ready: [{ currency: 'gbp', payouts: 2, amount: '72.00' }],
      },
      tickets: {
        sold: 3,
        free: 1,
        events: 1,
        attended: 0,
        attended_percent: null,
      },
      money: [
        {
          currency: 'gbp',
          tickets: 2,
          gross: '40.00',
          refunded: '0.00',
          share: '36.00',
          paid_out: '0.00',
          ready: '0.00',
          held: '36.00',
        },
      ],
      locations: [{ country: 'GB', city: 'London' }],
      latest_sales: [
        {
          booking_id: 'b1',
          bought_at: '2026-12-02T10:00:00Z',
          event_id: 'e1',
          event_title: 'Qawwali by the Sea',
          tickets: 2,
          tiers: ['Circle', 'Stalls'],
          amount: '55.00',
          currency: 'gbp',
        },
      ],
    })

    expect(
      await screen.findByText('£36.00', { selector: '.font-semibold' }),
    ).toBeInTheDocument()
    // One summary row per kind of task, like the admin's
    expect(screen.getByText('34 sent back')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Fix them' })).toHaveAttribute(
      'href',
      '/organizer/events',
    )
    expect(screen.getByText('2 payouts ready')).toBeInTheDocument()
    expect(screen.getByText(/£72.00 \(2\)/)).toBeInTheDocument()
    expect(screen.queryByText('Eventra earned')).not.toBeInTheDocument()
    // The latest sale, linked to its event's sales report
    expect(
      screen.getByRole('link', { name: 'Qawwali by the Sea' }),
    ).toHaveAttribute('href', '/organizer/events/e1/sales')
    expect(screen.getByText('2 tickets · Circle, Stalls')).toBeInTheDocument()
    expect(screen.getByText('£55.00')).toBeInTheDocument()
  })
})
