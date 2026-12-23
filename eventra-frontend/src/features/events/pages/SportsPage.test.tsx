import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { eventItem, page, renderPage } from '@/test/render-page'
import { SportsPage } from './SportsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const match = (id: string, home: string, away: string, extra: object = {}) =>
  eventItem(id, `${home} vs ${away}`, {
    event_type: 'sports_match',
    home_team: { id: `${id}h`, sport: 's', name: home, logo: null },
    away_team: { id: `${id}a`, sport: 's', name: away, logo: null },
    league: null,
    lowest_price: '45.00',
    currency: 'usd',
    ...extra,
  })
const MATCHES = [
  match('m1', 'Rovers', 'Harbour'),
  match('m2', 'United', 'City', { sold_out: true }),
]

afterEach(() => vi.mocked(apiFetch).mockReset())

it('leads with the next match and lists the others under their day', async () => {
  vi.mocked(apiFetch).mockResolvedValue(page(MATCHES))
  renderPage(<SportsPage />, { url: '/sports' })

  expect(
    await screen.findByRole('heading', { level: 2, name: 'Rovers v Harbour' }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('link', {
      name: /Rovers v Harbour.*From \$45\.00|From \$45\.00.*Rovers v Harbour/,
    }),
  ).toHaveAttribute('href', '/events/m1')

  const day = screen.getByRole('region', { name: 'Friday June 4, 2027' })
  const row = within(day).getByRole('link')
  expect(row).toHaveAttribute('href', '/events/m2')
  expect(row).toHaveTextContent('Sold out')
  expect(row).not.toHaveTextContent('$45.00')
})

it('lists every match on later pages', async () => {
  vi.mocked(apiFetch).mockResolvedValue({
    ...page(MATCHES),
    previous: 'http://api.test/events/',
  })
  renderPage(<SportsPage />, { url: '/sports?page=2' })

  const day = await screen.findByRole('region', { name: /Friday June 4/ })
  expect(within(day).getAllByRole('link')).toHaveLength(2)
})

it('searches the matches, and shows them all again', async () => {
  vi.mocked(apiFetch).mockResolvedValue(page(MATCHES))
  renderPage(<SportsPage />, { url: '/sports?page=2' })

  const box = await screen.findByRole('searchbox', { name: 'Search matches' })
  fireEvent.change(box, { target: { value: ' premier league ' } })
  fireEvent.submit(screen.getByRole('search'))

  // A search lists every match it found, without the large card
  expect(await screen.findByRole('status')).toHaveTextContent(
    '2 matches for “premier league”',
  )
  expect(vi.mocked(apiFetch).mock.lastCall?.[1]?.query).toMatchObject({
    event_type: 'sports_match',
    search: 'premier league',
    page: 1,
  })
  const day = screen.getByRole('region', { name: /Friday June 4/ })
  expect(within(day).getAllByRole('link')).toHaveLength(2)

  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(
    await screen.findByRole('heading', { level: 2, name: 'Rovers v Harbour' }),
  ).toBeInTheDocument()
  expect(screen.getByRole('searchbox')).toHaveValue('')
})

it('says when a search finds nothing', async () => {
  vi.mocked(apiFetch).mockResolvedValue(page([]))
  renderPage(<SportsPage />, { url: '/sports?q=cricket' })

  expect(
    await screen.findByRole('heading', { name: 'No matches for “cricket”' }),
  ).toBeInTheDocument()
  expect(screen.getByRole('searchbox')).toHaveValue('cricket')

  vi.mocked(apiFetch).mockResolvedValue(page(MATCHES))
  fireEvent.click(screen.getByRole('button', { name: 'See all matches' }))
  expect(
    await screen.findByRole('heading', { level: 2, name: 'Rovers v Harbour' }),
  ).toBeInTheDocument()
})
