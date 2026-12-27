import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch, type RequestOptions } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { PayoutsPage } from './PayoutsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const EVENT_ID = '55555555-5555-4555-8555-555555555555'
const READY = {
  event_id: EVENT_ID,
  event_title: 'Late Set Comedy Night',
  organizer_name: 'Omar Organizer',
  venue_name: 'The Foundry Hall',
  completed_at: '2026-12-07T23:00:00Z',
  payout_available_at: '2026-12-08T23:00:00Z',
  eligible: true,
  time_zone: 'Asia/Karachi',
  currency: 'gbp',
  gross_revenue: '1400.00',
  platform_fee: '137.80',
  net_amount: '1240.20',
  paid_to: {
    name: 'Omar Organizer',
    provider: 'Bank',
    account_number: '•••• 6835',
  },
}

// The ready event is past its 24-hour wait, so only `eligible=true` lists it
function serve(scope: 'organizer' | 'admin') {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    if (
      path === '/admin/payouts/ready/' ||
      path === '/organizer/payouts/upcoming/'
    )
      return page(options.query?.eligible ? [READY] : [])
    if (path.endsWith('/partial-refunds/'))
      return { refunds: 3, amount: '42.00' }
    return page([])
  })
  renderPage(<PayoutsPage scope={scope} />)
}

// Phones (and jsdom) show the list first; opening an item shows its panel
async function openEvent() {
  fireEvent.click(
    await screen.findByRole('button', { name: /Late Set Comedy Night/ }),
  )
}

describe('PayoutsPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('loads all three lists again with one Try again', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new ApiError(500, 'Our side broke.'))
    renderPage(<PayoutsPage scope="organizer" />)
    const again = await screen.findByRole('button', { name: 'Try again' })

    vi.mocked(apiFetch).mockResolvedValue(page([]))
    fireEvent.click(again)
    expect(
      await screen.findByRole('heading', { name: 'No payouts yet.' }),
    ).toBeInTheDocument()
  })

  it('counts each tab from the server and pages through it', async () => {
    const paid = (n: number) => ({
      id: `p${n}`,
      event_id: `e${n}`,
      event_title: `Paid night ${n}`,
      status: 'settled',
      currency: 'gbp',
      gross_revenue: '10.00',
      platform_fee: '1.00',
      net_amount: '9.00',
      created_at: '2026-11-01T10:00:00Z',
      settled_at: '2026-11-01T10:00:00Z',
      paid_to: null,
    })
    vi.mocked(apiFetch).mockImplementation(
      async (path: string, options: RequestOptions = {}) => {
        if (path === '/admin/payouts/')
          return options.query?.page === 2
            ? { count: 51, next: null, previous: 'p1', results: [paid(51)] }
            : { count: 51, next: 'p2', previous: null, results: [paid(1)] }
        return path === '/admin/payouts/ready/' && options.query?.eligible
          ? page([READY])
          : page([])
      },
    )
    renderPage(<PayoutsPage scope="admin" />, { url: '/?tab=paid' })

    expect(
      await screen.findByRole('button', { name: 'Paid out 51' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ready 1' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Upcoming 0' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      await screen.findByRole('button', { name: /Paid night 51/ }),
    ).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
  })

  it('pays out a ready event after confirming', async () => {
    serve('admin')
    await openEvent()

    // How the share is worked out, and where and when it goes
    for (const text of [
      '£1,400.00',
      '−£137.80',
      'Omar Organizer, Bank •••• 6835',
      'Available from',
    ])
      expect(screen.getByText(text)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Pay out £1,240.20/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Pay out' }))

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(
        `/admin/events/${EVENT_ID}/payouts/`,
        { method: 'POST' },
      ),
    )
  })

  it('refunds part of every ticket only for a whole percent from 1 to 99', async () => {
    serve('admin')
    await openEvent()

    fireEvent.click(
      screen.getByRole('button', { name: 'Refund part of every ticket…' }),
    )
    const field = await screen.findByLabelText('Percent to refund')
    fireEvent.change(field, { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Refund buyers' }))
    expect(
      await screen.findByText('Enter a whole number from 1 to 99.'),
    ).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith(
      `/admin/events/${EVENT_ID}/partial-refunds/`,
      expect.anything(),
    )

    fireEvent.change(field, { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: 'Refund buyers' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(
        `/admin/events/${EVENT_ID}/partial-refunds/`,
        { method: 'POST', body: { percent: 25 } },
      ),
    )
  })

  it('gives organizers no admin actions', async () => {
    serve('organizer')
    await openEvent()

    expect(screen.getByText('Your share')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Pay out/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Refund part/ }),
    ).not.toBeInTheDocument()
  })
})
