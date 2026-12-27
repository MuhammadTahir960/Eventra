import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import {
  eventItem,
  moreActions,
  page,
  renderPage,
  salesReport,
} from '@/test/render-page'
import { OrganizerEventsPage } from './OrganizerEventsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const E1 = 'a1111111-1111-4111-8111-111111111111'
const E2 = 'a2222222-2222-4222-8222-222222222222'
const E3 = 'a3333333-3333-4333-8333-333333333333'

// The door opened already, so the door check is offered
const ON_SALE = eventItem(E1, 'The Glass Orchard', {
  door_opens_at: '2026-01-01T09:00:00Z',
  // The API sends the venue whole, so the card needs no venue list
  venue: { id: 'v1', name: 'The Foundry', city: 'Riverside' },
})
const SENT_BACK = eventItem(E2, 'A Midsummer Rehearsal', {
  status: 'rejected',
  rejection_reason: 'Add the running time.',
  sent_back_at: '2026-11-29T10:00:00Z',
})
const MATCH = eventItem(E3, 'Riverside FC v Northgate', {
  event_type: 'sports_match',
})

// "Sent back" asks for sent-back events; "All events" for the rest
function serve(url = '/organizer/events', onSale: object = ON_SALE) {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    if (path === '/organizer/events/')
      return String(options.query?.status).includes('rejected')
        ? page([SENT_BACK])
        : page([onSale, MATCH])
    if (path === `/events/${E1}/sales/`)
      return salesReport({
        tickets_sold: 5,
        tickets_kept: 2,
        capacity: 168,
        gross_revenue: '190.00',
        refunded: '114.10',
        tiers: [
          {
            name: 'Orchestra',
            price: '38.00',
            sold: 5,
            kept: 2,
            capacity: 112,
            gross_revenue: '190.00',
          },
        ],
      })
    if (path.endsWith('/sales/')) return salesReport()
    return page([])
  })
  renderPage(<OrganizerEventsPage />, { url })
}

const ALL = '/organizer/events?view=all'

async function openEvent(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: title }))
  return within(screen.getByRole('complementary', { name: 'Event' }))
}

describe('OrganizerEventsPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('opens on what was sent back, with every other event a tab away', async () => {
    serve()
    expect(
      await screen.findByRole('button', { name: 'A Midsummer Rehearsal' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Sent back Sun, Nov 29')).toBeInTheDocument()
    expect(screen.queryByText(/Omar/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sent back 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(apiFetch).toHaveBeenCalledWith(
      '/organizer/events/',
      expect.objectContaining({
        query: expect.objectContaining({
          status: ['rejected'],
          ordering: 'start,listed',
        }),
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'All events 2' }))
    expect(
      await screen.findByRole('button', { name: 'The Glass Orchard' }),
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual([
      'All statuses',
      'Pending approval',
      'On sale',
      'Cancelled',
      'Completed',
    ])
  })

  it('shows an event on sale with its sales and every next step', async () => {
    serve(ALL)
    const panel = await openEvent('The Glass Orchard')

    expect(await panel.findByText('2 / 168')).toBeInTheDocument()
    expect(panel.getByText('£75.90')).toBeInTheDocument()
    expect(panel.getByText('The Foundry, Riverside')).toBeInTheDocument()
    for (const [name, href] of [
      ['Edit event →', `/organizer/events/${E1}`],
      ['Sales report →', `/organizer/events/${E1}/sales`],
      ['View listing →', `/events/${E1}`],
      ['Door check →', `/organizer/events/${E1}/door`],
    ])
      expect(panel.getByRole('link', { name })).toHaveAttribute('href', href)
    const menu = await moreActions(panel)
    for (const name of ['Postpone…', /Cancel and refund/])
      expect(menu.getByRole('menuitem', { name })).toBeInTheDocument()
  })

  it('no longer offers to cancel an event with buyers once it has ended', async () => {
    serve(ALL, {
      ...ON_SALE,
      start_datetime: '2020-01-01T18:00:00Z',
      end_datetime: '2020-01-01T21:00:00Z',
    })
    const panel = await openEvent('The Glass Orchard')
    expect(await panel.findByText('2 / 168')).toBeInTheDocument()
    const menu = await moreActions(panel)
    expect(menu.queryByRole('menuitem', { name: /Cancel/ })).toBeNull()
  })

  it('shows the event’s own photo on its card, for the reviewer too', async () => {
    serve(ALL, { ...ON_SALE, photo: 'https://media.example/orchard.webp' })
    const panel = await openEvent('The Glass Orchard')
    expect(panel.getByAltText('Photo for The Glass Orchard')).toHaveAttribute(
      'src',
      'https://media.example/orchard.webp',
    )
  })

  it('postpones an event once both dates are filled in', async () => {
    serve(ALL)
    const menu = await moreActions(await openEvent('The Glass Orchard'))
    fireEvent.click(menu.getByRole('menuitem', { name: 'Postpone…' }))

    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    const save = await screen.findByRole('button', { name: 'Postpone event' })
    type('New start', '')
    fireEvent.click(save)
    expect(screen.getByText('Pick the new start.')).toBeInTheDocument()
    expect(screen.queryByText('Pick the new end.')).not.toBeInTheDocument()

    type('New start', '2027-07-01T14:00')
    type('New end', '2027-07-01T16:00')
    fireEvent.click(save)
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(`/events/${E1}/postponements/`, {
        method: 'POST',
        body: {
          start_datetime: '2027-07-01T14:00',
          end_datetime: '2027-07-01T16:00',
        },
      }),
    )
  })

  it('offers the door check only once the door is open', async () => {
    serve(ALL, { ...ON_SALE, door_opens_at: '2099-01-01T09:00:00Z' })
    const panel = await openEvent('The Glass Orchard')

    expect(await panel.findByText('2 / 168')).toBeInTheDocument()
    expect(
      panel.queryByRole('link', { name: 'Door check →' }),
    ).not.toBeInTheDocument()
  })

  it('shows why an event was sent back, with no sales to report', async () => {
    serve()
    const panel = await openEvent('A Midsummer Rehearsal')

    expect(panel.getByText('Add the running time.')).toBeInTheDocument()
    // Nobody holds a ticket, so there's nothing to refund
    expect(panel.queryByText(/refund/)).not.toBeInTheDocument()
    expect(
      (await moreActions(panel)).getByRole('menuitem', {
        name: 'Cancel event…',
      }),
    ).toBeInTheDocument()
    expect(
      panel.queryByRole('link', { name: 'Sales report →' }),
    ).not.toBeInTheDocument()
  })

  it('tells the organizer buyers keep a sent-back event with sales', async () => {
    vi.mocked(apiFetch).mockImplementation(async (path) => {
      if (path === '/organizer/events/') return page([SENT_BACK])
      if (path === `/events/${E2}/sales/`)
        return salesReport({ tickets_sold: 3, tickets_kept: 3 })
      return page([])
    })
    renderPage(<OrganizerEventsPage />)
    const panel = await openEvent('A Midsummer Rehearsal')

    expect(
      await panel.findByText(/Buyers keep their tickets while it’s fixed/),
    ).toBeInTheDocument()
    expect(
      (await moreActions(panel)).getByRole('menuitem', {
        name: 'Cancel and refund everyone…',
      }),
    ).toBeInTheDocument()
  })

  it('does not offer to edit a match, which admins curate', async () => {
    serve(ALL)
    const panel = await openEvent('Riverside FC v Northgate')

    expect(
      panel.queryByRole('link', { name: 'Edit event →' }),
    ).not.toBeInTheDocument()
  })
})
