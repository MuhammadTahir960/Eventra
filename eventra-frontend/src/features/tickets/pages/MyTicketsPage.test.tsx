import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, type RequestOptions } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { MyTicketsPage } from './MyTicketsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const ticket = (n: number, eventId: string, title: string) => ({
  id: `t${n}`,
  booking: `b${n}`,
  event_id: eventId,
  event_title: title,
  section: 'Stalls',
  row_label: 'A',
  seat_number: n,
  ticket_code: `CODE-${n}`,
  price: '30.00',
  attendee_name: 'Alex Attendee',
  status: 'valid',
  created_at: '2026-11-01T10:00:00Z',
})

const event = (id: string, title: string) => ({
  id,
  title,
  status: 'approved',
  venue: null,
  category: null,
  start_datetime: '2027-06-04T13:00:00Z',
  end_datetime: '2027-06-04T15:00:00Z',
  time_zone: 'Europe/London',
  postponed_from: null,
})

describe('MyTicketsPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('asks the server for each tab and pages through it', async () => {
    vi.mocked(apiFetch).mockImplementation(
      async (path: string, options: RequestOptions = {}) => {
        if (path === '/tickets/') {
          if (options.query?.when === 'past') return page([])
          return options.query?.page === 2
            ? {
                count: 51,
                next: null,
                previous: 'p1',
                results: [ticket(51, 'e2', 'Winter Gala')],
              }
            : {
                count: 51,
                next: 'p2',
                previous: null,
                results: [ticket(1, 'e1', 'The Glass Orchard')],
              }
        }
        if (path === '/events/e1/') return event('e1', 'The Glass Orchard')
        if (path === '/events/e2/') return event('e2', 'Winter Gala')
        return page([])
      },
    )
    renderPage(<MyTicketsPage />, { url: '/bookings' })

    expect(await screen.findByText('The Glass Orchard')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Winter Gala')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Past' }))
    expect(
      await screen.findByRole('heading', { name: 'No past tickets.' }),
    ).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(
      '/tickets/',
      expect.objectContaining({
        query: expect.objectContaining({ when: 'past' }),
      }),
    )
  })

  it('opens one order at a time and shows the code of the ticket picked', async () => {
    const titles = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((x) => `Show ${x}`)
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === '/tickets/')
        return page([
          { ...ticket(1, 'e0', titles[0]), status: 'used' },
          { ...ticket(2, 'e0', titles[0]), booking: 'b1' },
          ...titles
            .slice(1)
            .map((title, i) => ticket(i + 3, `e${i + 1}`, title)),
        ])
      const id = path.split('/')[2]
      const n = Number(id.slice(1))
      return {
        ...event(id, titles[n]),
        start_datetime: `2027-06-0${n + 1}T13:00:00Z`,
      }
    })
    renderPage(<MyTicketsPage />, { url: '/bookings' })

    // The next event is open, on the ticket that still gets someone in
    const first = await screen.findByRole('article', { name: 'Show A' })
    expect(first).toHaveTextContent('CODE-2')
    fireEvent.click(screen.getByRole('button', { name: /^Ticket 1,/ }))
    expect(first).toHaveTextContent('already used')
    expect(first).not.toHaveTextContent('CODE-')

    // The seventh is a row under Later
    expect(screen.getByRole('heading', { name: 'Later' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Show G/ }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByRole('article')).toHaveTextContent('CODE-8')
    expect(screen.getByRole('heading', { name: 'Show G' })).toHaveFocus()
  })

  it.each([
    ['completed', 1],
    ['cancelled', 0],
  ])(
    'looks back on past events people went to (%s: %i)',
    async (status, headings) => {
      vi.mocked(apiFetch).mockImplementation(async (path: string) =>
        path === '/tickets/'
          ? page([ticket(1, 'e1', 'The Glass Orchard')])
          : { ...event('e1', 'The Glass Orchard'), status },
      )
      renderPage(<MyTicketsPage />, { url: '/bookings?tab=past' })

      await screen.findByText('The Glass Orchard')
      expect(
        screen.queryAllByRole('heading', { name: 'Some days stay with you.' }),
      ).toHaveLength(headings)
    },
  )
})
