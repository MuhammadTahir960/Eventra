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
    expect(await screen.findByText('No past tickets')).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(
      '/tickets/',
      expect.objectContaining({
        query: expect.objectContaining({ when: 'past' }),
      }),
    )
  })
})
