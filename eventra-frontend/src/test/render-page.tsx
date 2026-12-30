import { authStore, type SessionUser } from '@/features/auth/auth-store'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import type { EventSeat } from '@/features/seating/types'

// One page of a DRF list response
export const page = (results: unknown[]) => ({
  count: results.length,
  next: null,
  previous: null,
  results,
})

// Renders a page with a fresh query client (no retries) at `url`; pass
// `path` when the page reads route params
export function renderPage(
  ui: ReactElement,
  { url = '/', path }: { url?: string; path?: string } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createMemoryRouter(
    // The second route stands in for every other page
    [
      { path: path ?? '*', element: ui },
      { path: '*', element: null },
    ],
    { initialEntries: [url] },
  )
  return {
    client,
    router,
    ...render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  }
}

export const sessionUser = (extra: Partial<SessionUser> = {}): SessionUser => ({
  id: 'u1',
  email: 'omar@example.com',
  username: 'omar',
  role: 'attendee',
  first_name: 'Omar',
  last_name: 'Organizer',
  full_name: 'Omar Organizer',
  gender: '',
  avatar: null,
  created_at: '2026-06-15T12:00:00Z',
  is_demo: false,
  ...extra,
})

export const signIn = (extra: Partial<SessionUser>) =>
  authStore.setSession(sessionUser(extra), 'test-access', 'test-refresh')

// One seat as the seat list and the live socket send it
export const seatItem = (
  id: string,
  extra: Partial<EventSeat> = {},
): EventSeat => ({
  id,
  section: 'Stalls',
  row_label: 'A',
  seat_number: 1,
  standing: false,
  ticket_tier: 't1',
  tier_name: 'Stalls',
  price: '40.00',
  status: 'available',
  ...extra,
})

// An event as the workspace lists it, on sale; override what a test needs
export const eventItem = (id: string, title: string, extra: object = {}) => ({
  id,
  title,
  description: 'A night out.',
  status: 'approved',
  event_type: 'general',
  organizer: 'org-1',
  organizer_name: 'Omar Organizer',
  venue: null,
  category: null,
  start_datetime: '2027-06-04T13:00:00Z',
  end_datetime: '2027-06-04T15:00:00Z',
  time_zone: 'Europe/London',
  postponed_from: null,
  rejection_reason: '',
  sent_back_at: null,
  created_at: '2026-11-29T10:00:00Z',
  updated_at: '2026-11-29T10:00:00Z',
  tickets_held: 0,
  ...extra,
})

// A sales report with nothing sold; override what a test needs
export const salesReport = (overrides: object = {}) => ({
  currency: 'gbp',
  capacity: 100,
  tickets_sold: 0,
  tickets_kept: 0,
  tickets_refunded: 0,
  attended: 0,
  gross_revenue: '0.00',
  refunded: '0.00',
  net_amount: '0.00',
  payout_status: 'free',
  failed_refunds: 0,
  tiers: [],
  ...overrides,
})

// Opens a card's "More actions" menu and returns it
export async function moreActions(card: ReturnType<typeof within>) {
  fireEvent.click(card.getByRole('button', { name: 'More actions' }))
  return within(await screen.findByRole('menu'))
}
