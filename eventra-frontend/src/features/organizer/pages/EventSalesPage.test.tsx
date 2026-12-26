import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, type RequestOptions } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import type { EventSales, TicketSale } from '../api'
import { EventSalesPage } from './EventSalesPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const ID = '11111111-1111-4111-8111-111111111111'

const SALES: EventSales = {
  currency: 'gbp',
  capacity: 120,
  tickets_sold: 105,
  tickets_kept: 103,
  tickets_refunded: 2,
  attended: 97,
  gross_revenue: '2700.00',
  refunded: '40.00',
  net_amount: '2394.00',
  payout_status: 'ready',
  failed_refunds: 0,
  tiers: [
    {
      name: 'Stalls',
      price: '30.00',
      sold: 60,
      kept: 58,
      capacity: 70,
      gross_revenue: '1800.00',
    },
  ],
}

const EVENT = {
  id: ID,
  title: 'Northern Lights Folk Night',
  status: 'completed',
  start_datetime: '2026-11-21T19:30:00Z',
  end_datetime: '2026-11-21T22:30:00Z',
  time_zone: 'Europe/London',
  postponed_from: null,
}

const TICKET: TicketSale = {
  id: 't1',
  ticket_code: '7QKM-4R2X-9HTB',
  buyer_name: 'Amelia Hart',
  seat: 'Stalls, row C, seat 12',
  bought_at: '2026-11-02T14:05:00Z',
  used_at: null,
  status: 'refunded',
  price: '30.00',
  refunded: '30.00',
}

function serve(scope: 'organizer' | 'admin' = 'organizer') {
  vi.mocked(apiFetch).mockImplementation(
    async (path: string, options: RequestOptions = {}) => {
      if (path === `/events/${ID}/`) return EVENT
      if (path === `/events/${ID}/sales/`) return SALES
      if (path === `/events/${ID}/sales/tickets/`) {
        const matches =
          !options.query?.search || options.query.search === 'amelia'
        return page(matches ? [TICKET] : [])
      }
      return page([])
    },
  )
  renderPage(<EventSalesPage scope={scope} />, {
    url: `/${scope}/events/${ID}/sales`,
    path: `/${scope}/events/:id/sales`,
  })
}

describe('EventSalesPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('shows the totals, the ticket types and who holds each ticket', async () => {
    serve()

    expect(await screen.findByText('£2,394.00')).toBeInTheDocument()
    expect(screen.getByText('Your share')).toBeInTheDocument()
    expect(screen.getByText('Ready to send')).toBeInTheDocument()
    expect(screen.getByText(/^Your share is 90% of/)).toBeInTheDocument()
    expect(screen.getByText('of 103 tickets, 94%')).toBeInTheDocument()
    expect(
      screen.getByRole('rowheader', { name: 'Stalls' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('Amelia Hart')).toBeInTheDocument()
    expect(screen.getByText('Can’t be scanned')).toBeInTheDocument()
  })

  it('calls it the organizer’s share for an admin', async () => {
    serve('admin')

    expect(await screen.findByText('Organizer’s share')).toBeInTheDocument()
    expect(screen.queryByText('Your share')).not.toBeInTheDocument()
  })

  it('searches the tickets by name', async () => {
    serve()
    await screen.findByText('Amelia Hart')

    fireEvent.change(screen.getByLabelText('Search by name or ticket code'), {
      target: { value: 'nobody' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    expect(
      await screen.findByRole('heading', { name: 'No one by that name.' }),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(
        `/events/${ID}/sales/tickets/`,
        expect.objectContaining({
          query: expect.objectContaining({ search: 'nobody' }),
        }),
      ),
    )
  })
})
