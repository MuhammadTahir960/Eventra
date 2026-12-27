import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { matchRoutes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, type RequestOptions } from '@/lib/api-client'
import {
  eventItem,
  moreActions,
  page,
  renderPage,
  salesReport,
  signIn,
} from '@/test/render-page'
import { router } from '@/app/router'
import { authStore } from '@/features/auth/auth-store'
import { AdminEventsPage } from './AdminEventsPage'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    custom: vi.fn(),
    dismiss: vi.fn(),
  },
}))
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const PENDING = eventItem(
  'a1111111-1111-4111-8111-111111111111',
  'A Midsummer Rehearsal',
  { status: 'pending_approval' },
)
const ON_SALE = eventItem(
  'a2222222-2222-4222-8222-222222222222',
  'The Glass Orchard',
  { status: 'approved' },
)
const SENT_BACK = eventItem(
  'a3333333-3333-4333-8333-333333333333',
  'Open Mic Marathon',
  {
    status: 'rejected',
    rejection_reason: 'Shorten it.',
    sent_back_at: '2026-11-29T10:00:00Z',
  },
)
const CANCELLED = eventItem(
  'a4444444-4444-4444-8444-444444444444',
  'Winter Gala',
  { status: 'cancelled' },
)

const EDITED = eventItem(
  'a6666666-6666-4666-8666-666666666666',
  'Late Set Comedy Night',
  { status: 'pending_approval', tickets_held: 12 },
)

function serve(
  sales: Record<string, object> = {},
  waiting = [PENDING],
  url = '/admin/events',
) {
  vi.mocked(apiFetch).mockImplementation(
    async (path: string, options: RequestOptions = {}) => {
      if (path === '/events/') {
        const statuses = options.query?.status as unknown as string[]
        return statuses.includes('pending_approval')
          ? page(waiting)
          : page([ON_SALE, SENT_BACK, CANCELLED])
      }
      const id = path.split('/')[2]
      if (path.endsWith('/sales/')) return salesReport(sales[id])
      return {}
    },
  )
  renderPage(<AdminEventsPage />, { url })
}

const ALL = '/admin/events?view=all'

async function open(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: title }))
  return within(screen.getByRole('complementary', { name: 'Event' }))
}

const lastQueries = () =>
  vi
    .mocked(apiFetch)
    .mock.calls.filter(([path]) => path === '/events/')
    .map(([, options]) => options?.query)

// Renders the last approve toast on its own, as Sonner would
const lastToast = () => {
  const draw = vi.mocked(toast.custom).mock.lastCall![0] as () => ReactElement
  return within(render(draw()).container)
}

const approvals = () =>
  vi
    .mocked(apiFetch)
    .mock.calls.filter(([path]) => String(path).endsWith('/approve/'))

describe('AdminEventsPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    vi.mocked(toast.custom).mockClear()
    vi.useRealTimers()
    authStore.clear()
  })

  it('opens on the listings to review, with every event a tab away', async () => {
    serve()
    expect(
      await screen.findByRole('button', { name: 'A Midsummer Rehearsal' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'The Glass Orchard' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'To review 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(lastQueries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: ['pending_approval'],
          ordering: 'start,listed',
        }),
        expect.objectContaining({
          status: ['approved', 'rejected', 'cancelled', 'completed'],
          ordering: '-listed',
        }),
      ]),
    )

    fireEvent.click(await screen.findByRole('button', { name: 'All events 3' }))
    expect(
      await screen.findByRole('button', { name: 'The Glass Orchard' }),
    ).toBeInTheDocument()
    expect(
      within(screen.getByLabelText('Status')).queryByRole('option', {
        name: 'Pending approval',
      }),
    ).not.toBeInTheDocument()
  })

  it('approves a listing after a few seconds for Undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve()
    const card = await open('A Midsummer Rehearsal')
    expect(card.getByText('By Omar Organizer')).toBeInTheDocument()

    fireEvent.click(
      card.getByRole('button', { name: 'Approve and put on sale' }),
    )
    expect(approvals()).toHaveLength(0)
    expect(
      screen.queryByRole('button', { name: 'A Midsummer Rehearsal' }),
    ).not.toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(apiFetch).toHaveBeenCalledWith(
      `/admin/events/${PENDING.id}/approve/`,
      { method: 'POST', headers: { 'If-Match': `"${PENDING.updated_at}"` } },
    )
  })

  it('loads a listing again when its approval is refused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve()
    const card = await open('A Midsummer Rehearsal')
    const answer = vi.mocked(apiFetch).getMockImplementation()!
    vi.mocked(apiFetch).mockImplementation((path, options) =>
      path.endsWith('/approve/')
        ? Promise.reject(new Error('changed'))
        : answer(path, options),
    )
    fireEvent.click(
      card.getByRole('button', { name: 'Approve and put on sale' }),
    )
    const before = lastQueries().length

    await act(() => vi.advanceTimersByTimeAsync(5000))

    expect(lastQueries().length).toBeGreaterThan(before)
    expect(
      await screen.findByRole('button', { name: 'A Midsummer Rehearsal' }),
    ).toBeInTheDocument()
  })

  it('takes an approval back with Undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve()
    const card = await open('A Midsummer Rehearsal')
    fireEvent.click(
      card.getByRole('button', { name: 'Approve and put on sale' }),
    )

    fireEvent.click(lastToast().getByRole('button', { name: 'Undo' }))
    await act(() => vi.advanceTimersByTimeAsync(5000))

    expect(approvals()).toHaveLength(0)
    expect(
      screen.getByRole('button', { name: 'A Midsummer Rehearsal' }),
    ).toBeInTheDocument()
  })

  it('opens the next listing after a decision', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const next = eventItem(
      'a7777777-7777-4777-8777-777777777777',
      'Winter Strings Evening',
      { status: 'pending_approval' },
    )
    serve({}, [PENDING, next])
    const card = await open('A Midsummer Rehearsal')

    fireEvent.click(
      card.getByRole('button', { name: 'Approve and put on sale' }),
    )

    const panel = within(screen.getByRole('complementary', { name: 'Event' }))
    expect(
      await panel.findByRole('heading', { name: 'Winter Strings Evening' }),
    ).toBeInTheDocument()
    const shown = lastToast()
    expect(shown.getByText('A Midsummer Rehearsal is on sale')).toBeVisible()
    expect(
      shown.getByText('1 left to review · showing the next one'),
    ).toBeVisible()
  })

  it('asks before approving changes to an event with buyers', async () => {
    serve({}, [EDITED])
    const card = await open('Late Set Comedy Night')
    expect(card.getByText(/Buyers hold 12 tickets/)).toBeInTheDocument()

    fireEvent.click(
      card.getByRole('button', { name: 'Approve and put on sale' }),
    )

    expect(
      await screen.findByRole('alertdialog', { name: 'Approve the changes?' }),
    ).toBeInTheDocument()
    expect(toast.custom).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Approve the changes' }))
    expect(
      lastToast().getByText('Late Set Comedy Night is on sale'),
    ).toBeVisible()
  })

  it('shows when each event was listed, by whom and any buyers', async () => {
    // An edit moves updated_at, not the day it was listed
    const edited = { ...EDITED, updated_at: new Date().toISOString() }
    serve({}, [PENDING, edited])
    const rows = within(
      (
        await screen.findByRole('button', { name: 'A Midsummer Rehearsal' })
      ).closest('table')!,
    )
    expect(rows.getAllByText(/^Listed .*29/)).toHaveLength(2)
    expect(rows.getAllByText(/Omar Organizer/)).toHaveLength(2)
    expect(rows.getByText('Edited · 12 tickets sold')).toBeInTheDocument()
  })

  it('opens on every event when nothing is waiting', async () => {
    serve({}, [])
    expect(
      await screen.findByRole('button', { name: 'The Glass Orchard' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'To review 0' }))
    expect(
      await screen.findByRole('heading', {
        name: 'Nothing waiting for review.',
      }),
    ).toBeInTheDocument()
  })

  it('sends a listing back only with a note', async () => {
    serve()
    const card = await open('A Midsummer Rehearsal')
    expect(
      card.queryByLabelText('Note to the organizer, needed to send it back'),
    ).not.toBeInTheDocument()

    fireEvent.click(card.getByRole('button', { name: 'Send back…' }))
    fireEvent.click(card.getByRole('button', { name: 'Send back' }))
    expect(
      await card.findByText('Tell the organizer what to change.'),
    ).toBeInTheDocument()

    fireEvent.change(
      card.getByLabelText('Note to the organizer, needed to send it back'),
      { target: { value: 'Keep the original date.' } },
    )
    fireEvent.click(card.getByRole('button', { name: 'Send back' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith(
        `/admin/events/${PENDING.id}/reject/`,
        { method: 'POST', body: { reason: 'Keep the original date.' } },
      ),
    )
  })

  it('shows a sent-back event waiting for its organizer', async () => {
    serve({}, [PENDING], ALL)
    const card = await open('Open Mic Marathon')

    expect(
      card.getByText('Sent back', { selector: 'span' }),
    ).toBeInTheDocument()
    expect(card.getByText(/Sent back Sun, Nov 29/)).toBeInTheDocument()
    expect(card.getByText('Shorten it.')).toBeInTheDocument()
    expect(
      card.getByText(/Waiting for the organizer to edit and resubmit/),
    ).toBeInTheDocument()
    expect(
      (await moreActions(card)).getByRole('menuitem', {
        name: 'Cancel event…',
      }),
    ).toBeInTheDocument()
  })

  it('links an Eventra event to pages that exist', async () => {
    signIn({ id: 'org-1', role: 'admin' })
    const own = eventItem(ON_SALE.id, 'The Glass Orchard', {
      door_opens_at: '2026-01-01T10:00:00Z',
    })
    serve({}, [own])
    const card = await open('The Glass Orchard')

    const links = card.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      'Edit event →',
      'Sales report →',
      'View listing →',
      'Door check →',
    ])
    for (const link of links) {
      const found = matchRoutes(router.routes, link.getAttribute('href')!)
      expect(found?.at(-1)?.route.path).not.toBe('*')
    }
  })

  it('offers to retry refunds only when some failed', async () => {
    serve(
      { [CANCELLED.id]: { tickets_sold: 1, failed_refunds: 1 } },
      [PENDING],
      ALL,
    )
    const card = await open('Winter Gala')
    expect(
      await card.findByRole('button', { name: 'Retry refunds' }),
    ).toBeInTheDocument()
  })

  it('hides retry when every refund went through', async () => {
    serve(
      { [CANCELLED.id]: { tickets_sold: 7, failed_refunds: 0 } },
      [PENDING],
      ALL,
    )
    const card = await open('Winter Gala')
    await card.findByText('Refunded')
    // Still what it sold, though nobody holds a ticket any more
    expect(card.getByText('7 / 100')).toBeInTheDocument()
    expect(
      card.queryByRole('button', { name: 'Retry refunds' }),
    ).not.toBeInTheDocument()
  })

  it('pages the review list and keeps the card on its listing', async () => {
    const more = eventItem(
      'a5555555-5555-4555-8555-555555555555',
      'A Late Arrival',
      { status: 'pending_approval' },
    )
    vi.mocked(apiFetch).mockImplementation(
      async (path: string, options: RequestOptions = {}) => {
        if (path === '/events/') {
          const query = options.query ?? {}
          if (
            !(query.status as unknown as string[]).includes('pending_approval')
          )
            return page([ON_SALE])
          return query.page === 2
            ? { count: 51, next: null, previous: 'p1', results: [more] }
            : { count: 51, next: 'p2', previous: null, results: [PENDING] }
        }
        return path.endsWith('/sales/') ? salesReport() : {}
      },
    )
    renderPage(<AdminEventsPage />, { url: '/admin/events' })
    const card = await open('A Midsummer Rehearsal')

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(
      await screen.findByRole('button', { name: 'A Late Arrival' }),
    ).toBeInTheDocument()
    // Page 1's listing is off the list, and still on the card
    expect(
      screen.queryByRole('button', { name: 'A Midsummer Rehearsal' }),
    ).not.toBeInTheDocument()
    expect(
      card.getByRole('heading', { name: 'A Midsummer Rehearsal' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
  })
})
