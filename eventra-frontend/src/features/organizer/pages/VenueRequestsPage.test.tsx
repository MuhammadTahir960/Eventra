import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { VenueRequestsPage } from './VenueRequestsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const request = (id: string, venue_name: string, created_at: string) => ({
  id,
  requested_by: 'org-1',
  venue_name,
  city: 'Riverside',
  country: 'GB',
  notes: '',
  status: 'pending',
  admin_notes: '',
  created_at,
  reviewed_at: null,
})
const OLDER = request('r1', 'The Old Mill', '2026-11-01T10:00:00Z')
const NEWER = request('r2', 'Harbour Hall', '2026-11-20T10:00:00Z')

function serve(scope: 'organizer' | 'admin') {
  // The server orders them: "asked" oldest first, "-asked" newest first
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) =>
    path === '/venue-requests/'
      ? page(
          options.query?.ordering === '-asked'
            ? [NEWER, OLDER]
            : [OLDER, NEWER],
        )
      : page([]),
  )
  renderPage(<VenueRequestsPage scope={scope} />)
}

describe('VenueRequestsPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('declines a request with the admin’s reason', async () => {
    serve('admin')
    fireEvent.click(await screen.findByRole('button', { name: /The Old Mill/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Decline…' }))
    fireEvent.change(await screen.findByLabelText('Reason'), {
      target: { value: '  It closed last year.  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Decline request' }))

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/venue-requests/r1/reject/', {
        method: 'POST',
        body: { admin_notes: 'It closed last year.' },
      }),
    )
  })

  it('asks for the reason before declining', async () => {
    serve('admin')
    fireEvent.click(await screen.findByRole('button', { name: /The Old Mill/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Decline…' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Decline request' }),
    )

    expect(
      screen.getByText('Tell the organizer why it won’t be added.'),
    ).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalledWith(
      '/venue-requests/r1/reject/',
      expect.anything(),
    )
  })

  it('marks a request as added', async () => {
    serve('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Harbour Hall/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Mark added' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark added' }))

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/venue-requests/r2/fulfil/', {
        method: 'POST',
        body: undefined,
      }),
    )
  })

  it('shows organizers their newest request first, next to the form', async () => {
    serve('organizer')
    const names = await screen.findAllByText(/The Old Mill|Harbour Hall/)

    expect(names.map((name) => name.textContent)).toEqual([
      'Harbour Hall',
      'The Old Mill',
    ])
    expect(
      screen.getByRole('button', { name: 'Send request' }),
    ).toBeInTheDocument()
  })
})
