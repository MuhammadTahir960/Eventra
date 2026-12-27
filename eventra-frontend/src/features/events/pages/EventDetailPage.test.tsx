import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { eventItem, page, renderPage } from '@/test/render-page'
import { EventDetailPage } from './EventDetailPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const ID = 'a2222222-2222-4222-8222-222222222222'
const tier = (name: string, price: string) => ({ id: name, name, price })
const category = (id: string) => ({ id, name: id, icon: 'music' })

function open(
  extra: object = {},
  tiers = [tier('Circle', '45.00'), tier('Stalls', '30.00')],
) {
  const event = eventItem(ID, 'The Glass Orchard', {
    currency: 'usd',
    max_tickets_per_buyer: 4,
    lowest_price: '30.00',
    category: category('theatre'),
    ...extra,
  })
  vi.mocked(apiFetch).mockImplementation(async (path: string) => {
    if (path === `/events/${ID}/`) return event
    if (path === `/events/${ID}/ticket-tiers/`) return tiers
    if (path === '/events/')
      return page([
        event,
        eventItem('m1', 'Jazz', { category: category('music') }),
        eventItem('m2', 'Opera', { category: category('music') }),
        eventItem('m3', 'Ballet', { category: category('music') }),
        eventItem('t1', 'Hamlet', { category: category('theatre') }),
      ])
    return page([])
  })
  renderPage(<EventDetailPage />, { url: `/events/${ID}`, path: '/events/:id' })
}

const tickets = async () =>
  within(await screen.findByRole('region', { name: 'Tickets' }))

describe('EventDetailPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('shows every price, the lowest first, and the ticket limit', async () => {
    open()
    const card = await tickets()

    expect(await card.findByText('Circle')).toBeInTheDocument()
    expect(card.getByText(/^From/)).toHaveTextContent('From $30.00')
    expect(card.getByText(/Up to 4 tickets each/)).toBeInTheDocument()
    expect(card.getByRole('link', { name: 'Choose seats' })).toHaveAttribute(
      'href',
      `/events/${ID}/seats`,
    )
  })

  it('says free tickets can be returned, not refunded', async () => {
    open({ lowest_price: '0.00' }, [tier('Entry', '0.00')])
    const card = await tickets()

    expect(await card.findAllByText('Free')).toHaveLength(2)
    expect(card.queryByText(/^From/)).not.toBeInTheDocument()
    expect(screen.getByText(/return free tickets/)).toBeInTheDocument()
    expect(screen.queryByText(/Refunded in full/)).not.toBeInTheDocument()
  })

  it('says Free to the highest price when only some tickets are free', async () => {
    open({ lowest_price: '0.00', highest_price: '30.00' }, [
      tier('Lawn', '0.00'),
      tier('Stalls', '30.00'),
    ])
    const card = await tickets()

    expect(await card.findByText('Stalls')).toBeInTheDocument()
    expect(card.getByText(/^Free to/)).toHaveTextContent('Free to $30.00')
  })

  it('offers no way to buy once the event is cancelled', async () => {
    open({ status: 'cancelled' })
    const card = await tickets()

    expect(card.getByText(/not on sale/)).toBeInTheDocument()
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Choose seats' })).toBeNull()
  })

  it('says sold out instead of offering seats', async () => {
    open({ sold_out: true })
    const card = await tickets()

    expect(card.getByText(/Sold out/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Choose seats' })).toBeNull()
  })

  it('names the day an event ends when it runs past midnight', async () => {
    open({ end_datetime: '2027-06-05T01:00:00Z' })

    expect(await screen.findByText(/Friday, June 4, 2027/)).toBeInTheDocument()
    expect(screen.getByText(/Sat, Jun 5/)).toBeInTheDocument()
  })

  it('names the teams of a match unless its title already does', async () => {
    const match = {
      event_type: 'sports_match',
      home_team: { id: 'h', name: 'Riverside FC', logo: null },
      away_team: { id: 'a', name: 'Northgate United', logo: null },
    }
    open({ ...match, title: 'Cup final' })
    expect(await screen.findByText(/Riverside FC/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All matches' })).toHaveAttribute(
      'href',
      '/sports',
    )

    cleanup()
    open({ ...match, title: 'Riverside FC vs Northgate United' })
    expect(await screen.findAllByText(/Riverside FC/)).toHaveLength(1)
  })

  it('suggests other events, its own category first', async () => {
    open()
    const more = await screen.findByRole('region', { name: 'More coming up' })

    expect(
      within(more)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Hamlet', 'Jazz', 'Opera'])
  })

  it('asks only for other matches on a match page', async () => {
    open({ event_type: 'sports_match' })
    await tickets()

    const lists = () =>
      vi.mocked(apiFetch).mock.calls.filter(([path]) => path === '/events/')
    await waitFor(() => expect(lists()).toHaveLength(1))
    expect(lists()[0][1]?.query).toMatchObject({ event_type: 'sports_match' })
    // This answer holds none, so nothing else is suggested
    expect(
      screen.queryByRole('region', { name: 'More coming up' }),
    ).not.toBeInTheDocument()
  })
})
