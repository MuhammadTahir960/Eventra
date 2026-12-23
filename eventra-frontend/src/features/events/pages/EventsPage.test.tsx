import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { eventItem, page, renderPage } from '@/test/render-page'
import { EventsPage } from './EventsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const COMEDY = '3f0c1a2e-8b7d-4c6e-9a10-5d2b7c9e4f11'
const EVENTS = [
  eventItem('e1', 'Symphony', { lowest_price: '45.00', currency: 'usd' }),
  eventItem('e2', 'Pottery', { lowest_price: '0.00', currency: 'usd' }),
  eventItem('e3', 'Cocktails', {
    lowest_price: '10.00',
    currency: 'usd',
    sold_out: true,
    start_datetime: '2027-06-05T13:00:00Z',
  }),
]

const listQueries = () =>
  vi
    .mocked(apiFetch)
    .mock.calls.filter(([path]) => path === '/events/')
    .map(([, options]) => options?.query)

describe('EventsPage', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === '/events/') return page(EVENTS)
      if (path === '/events/locations/')
        return [{ country: 'PK', city: 'Lahore' }]
      if (path === '/categories/')
        return page([
          { id: COMEDY, name: 'Comedy', icon: 'laugh', admin_only: false },
          { id: 's', name: 'Sports', icon: 'football', admin_only: true },
        ])
      return page([])
    })
  })
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('lists events under their day, with the price or that it is sold out', async () => {
    renderPage(<EventsPage />, { url: '/events' })

    const first = await screen.findByRole('region', { name: /4 Friday June/ })
    expect(within(first).getAllByRole('link')).toHaveLength(2)
    expect(
      within(first).getByRole('link', { name: /Symphony.*From \$45\.00/ }),
    ).toHaveAttribute('href', '/events/e1')
    expect(
      within(first).getByRole('link', { name: /Pottery.*Free/ }),
    ).toBeInTheDocument()

    const second = screen.getByRole('region', { name: /5 Saturday June/ })
    const soldOut = within(second).getByRole('link', { name: /Cocktails/ })
    expect(soldOut).toHaveTextContent('Sold out')
    expect(soldOut).not.toHaveTextContent('$10.00')
  })

  it('filters by category and date, and clears them', async () => {
    renderPage(<EventsPage />, { url: '/events?page=3' })

    fireEvent.click(await screen.findByRole('button', { name: 'Comedy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next 7 days' }))
    await waitFor(() =>
      expect(listQueries().at(-1)).toMatchObject({
        category: COMEDY,
        date_to: expect.any(String),
        page: 1,
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Clear filters' }),
      ).not.toBeInTheDocument(),
    )
  })

  it('opens the same filters as a sheet that says what it found', async () => {
    renderPage(<EventsPage />, { url: `/events?category=${COMEDY}` })

    await screen.findByText('3 events, soonest first')
    fireEvent.click(screen.getByRole('button', { name: 'Filters (1)' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Filters' }))
    expect(sheet.getByRole('button', { name: 'Comedy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(sheet.getByRole('button', { name: 'Show 3 events' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
  })

  it('leaves matches to the sports page', async () => {
    vi.mocked(apiFetch).mockImplementation(async (path: string) =>
      path === '/categories/'
        ? page([
            { id: 's', name: 'Sports', icon: 'football', admin_only: true },
          ])
        : path === '/events/'
          ? page([])
          : [],
    )
    renderPage(<EventsPage />, { url: '/events?q=red+rovers' })

    expect(
      await screen.findByRole('link', { name: 'Search matches instead' }),
    ).toHaveAttribute('href', '/sports?q=red+rovers')
    expect(listQueries().at(-1)).toMatchObject({ event_type: 'general' })
    expect(
      screen.queryByRole('button', { name: 'Sports' }),
    ).not.toBeInTheDocument()
  })
})
