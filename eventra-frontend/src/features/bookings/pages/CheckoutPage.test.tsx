import type { ReactNode } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { eventItem, renderPage, seatItem } from '@/test/render-page'
import { useMyTickets } from '@/features/tickets/api'
import { saveCheckoutContext } from '../api'
import { CheckoutPage } from './CheckoutPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: async () => null }))
const confirmPayment = vi.hoisted(() => vi.fn())
vi.mock('@stripe/react-stripe-js', () => ({
  Elements: ({ children }: { children: ReactNode }) => children,
  PaymentElement: () => null,
  useElements: () => ({}),
  useStripe: () => ({ confirmPayment }),
}))

const BOOKING_ID = '66666666-6666-4666-8666-666666666666'
const EVENT_ID = '55555555-5555-4555-8555-555555555555'

function answer(status: string, secondsLeft = 300) {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === `/bookings/${BOOKING_ID}/`)
      return {
        id: BOOKING_ID,
        status,
        total_amount: '170.00',
        currency: 'aed',
        expires_in: status === 'pending' ? secondsLeft : null,
      }
    if (path === `/events/${EVENT_ID}/`)
      return eventItem(EVENT_ID, 'Desert Lights Live', { currency: 'aed' })
    if (path === `/bookings/${BOOKING_ID}/checkout/`)
      return {
        status: 'pending',
        client_secret: 'pi_1_secret_1',
        publishable_key: 'pk_test_1',
      }
    if (path.startsWith('/tickets/')) return { count: 0, results: [] }
    throw new Error(`Unexpected request: ${path}`)
  })
}

function open(status: string, secondsLeft?: number) {
  answer(status, secondsLeft)
  return renderPage(<CheckoutPage />, {
    url: `/checkout/${BOOKING_ID}`,
    path: '/checkout/:bookingId',
  })
}

const standing = {
  section: 'Pit',
  row_label: '',
  standing: true,
  tier_name: 'Pit',
  price: '25.00',
}

describe('CheckoutPage', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset()
    saveCheckoutContext(BOOKING_ID, {
      eventId: EVENT_ID,
      eventTitle: 'Desert Lights Live',
      seats: [
        ...[1, 2, 3].map((n) => seatItem(`a${n}`, { seat_number: n })),
        seatItem('p1', standing),
        seatItem('p2', { ...standing, seat_number: 2 }),
      ],
    })
  })

  it('sums up the order, with one line per standing area and a long list folded', async () => {
    const { container } = open('pending')
    const order = await screen.findByRole('region', { name: 'Order summary' })

    expect(within(order).getByText('Pit × 2').closest('li')).toHaveTextContent(
      '50.00',
    )
    expect(within(order).getAllByRole('listitem')).toHaveLength(4)
    expect(within(order).getByText(/170\.00/)).toBeInTheDocument()
    const fold = within(order).getByRole('button', { name: /^5 tickets/ })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'true')
    // Paying: the shell hides the header and footer
    expect(container.querySelector('[data-bare]')).not.toBeNull()
  })

  it('leaves out line prices when a price changed after the seats were picked', async () => {
    saveCheckoutContext(BOOKING_ID, {
      eventId: EVENT_ID,
      eventTitle: 'Desert Lights Live',
      seats: [seatItem('a1', { price: '99.00' })],
    })
    open('pending')
    const order = await screen.findByRole('region', { name: 'Order summary' })

    expect(within(order).getByRole('listitem')).toBeInTheDocument()
    expect(within(order).queryByText(/99\.00/)).not.toBeInTheDocument()
    expect(within(order).getByText(/170\.00/)).toBeInTheDocument()
  })

  it('offers new seats once the hold has ended', async () => {
    open('pending', -60)

    expect(
      await screen.findByRole('heading', { name: 'Your hold has ended.' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Choose seats again' }),
    ).toHaveAttribute('href', `/events/${EVENT_ID}/seats`)
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  })

  it('goes by the server’s seconds left, whatever the clock here says', async () => {
    const wrongClock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.now() + 6 * 60_000)
    open('pending')

    expect(await screen.findByRole('timer')).toHaveTextContent('5:00')
    wrongClock.mockRestore()
  })

  it('says the hold has ended when the server says so first, without its message', async () => {
    answer('pending')
    const server = vi.mocked(apiFetch).getMockImplementation()!
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path === `/bookings/${BOOKING_ID}/checkout/`)
        throw new ApiError(409, `Booking ${BOOKING_ID} has expired.`)
      return server(path, init)
    })
    renderPage(<CheckoutPage />, {
      url: `/checkout/${BOOKING_ID}`,
      path: '/checkout/:bookingId',
    })

    expect(
      await screen.findByRole('heading', { name: 'Your hold has ended.' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/has expired/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Seats held until/)).not.toBeInTheDocument()
  })

  it('shows a booking opened after it was paid with the header, and no doors', async () => {
    const { container } = open('confirmed')

    await screen.findByRole('link', { name: 'View my tickets' })
    expect(container.querySelector('[data-bare]')).toBeNull()
  })

  it('loads the ticket list again, so the new tickets are in it', async () => {
    const SeatPageTickets = () => {
      useMyTickets('upcoming', 1)
      return null
    }
    answer('confirmed')
    renderPage(
      <>
        <SeatPageTickets />
        <CheckoutPage />
      </>,
      { url: `/checkout/${BOOKING_ID}`, path: '/checkout/:bookingId' },
    )

    await waitFor(() =>
      expect(
        vi
          .mocked(apiFetch)
          .mock.calls.filter(([path]) => path.startsWith('/tickets/')),
      ).toHaveLength(2),
    )
  })

  it('explains a declined card, says nothing was charged and lets the buyer retry', async () => {
    confirmPayment.mockResolvedValueOnce({
      error: {
        type: 'card_error',
        message: 'Your card has insufficient funds.',
        payment_intent: { status: 'requires_payment_method' },
      },
    })
    open('pending')
    fireEvent.click(await screen.findByRole('button', { name: /^Pay/ }))

    const message = await screen.findByRole('alert')
    expect(message).toHaveTextContent('Your card has insufficient funds.')
    expect(message).toHaveTextContent('You haven’t been charged')
    expect(
      screen.getByRole('button', { name: /^Try again and pay/ }),
    ).toBeEnabled()
  })

  it('does not promise anything about the money when the connection drops', async () => {
    confirmPayment.mockResolvedValueOnce({
      error: { type: 'api_connection_error', message: 'Network problem.' },
    })
    open('pending')
    fireEvent.click(await screen.findByRole('button', { name: /^Pay/ }))

    expect(await screen.findByRole('alert')).not.toHaveTextContent('charged')
  })

  it('counts a retry of a payment that already went through as paid', async () => {
    confirmPayment.mockResolvedValueOnce({
      error: {
        type: 'invalid_request_error',
        payment_intent: { status: 'succeeded' },
      },
    })
    open('pending')
    fireEvent.click(await screen.findByRole('button', { name: /^Pay/ }))

    expect(
      await screen.findByText(/^Confirming your payment/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('slides the checkout page apart once paid, then shows only the tickets', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('scrollTo', vi.fn())
    confirmPayment.mockResolvedValueOnce({})
    const { container } = open('pending')
    fireEvent.click(await screen.findByRole('button', { name: /^Pay/ }))
    await screen.findByText(/^Confirming your payment/)

    answer('confirmed')
    const title = await screen.findByRole(
      'heading',
      { name: /You’re going/ },
      { timeout: 4_000 },
    )
    const checkout = container.querySelector('[data-bare]')!
    expect(checkout).toHaveAttribute('inert')

    // jsdom has no AnimationEvent, so React listens for the prefixed name
    const end = new Event('webkitAnimationEnd', { bubbles: true })
    Object.assign(end, { animationName: 'door' })
    fireEvent(checkout, end)
    expect(container.querySelector('[data-bare]')).toBeNull()
    expect(title).toHaveFocus()
    vi.unstubAllGlobals()
  })
})
