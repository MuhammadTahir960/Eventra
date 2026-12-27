import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/features/auth/auth-store'
import { ApiError, apiFetch } from '@/lib/api-client'
import { page, renderPage, signIn } from '@/test/render-page'
import { DoorPage } from './DoorPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const EVENT_ID = '22222222-2222-4222-8222-222222222222'

function open(checkIn: () => unknown) {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === `/events/${EVENT_ID}/`)
      return {
        id: EVENT_ID,
        title: 'Harbour Lights',
        status: 'approved',
        organizer: 'org-1',
      }
    if (path === `/events/${EVENT_ID}/check-ins/`) return checkIn()
    if (path === `/events/${EVENT_ID}/sales/`)
      return { tickets_sold: 3, tickets_kept: 2, attended: 1 }
    return page([])
  })
  renderPage(<DoorPage />, {
    url: `/organizer/events/${EVENT_ID}/door`,
    path: '/organizer/events/:id/door',
  })
}

const sales = () =>
  vi
    .mocked(apiFetch)
    .mock.calls.filter(([path]) => path === `/events/${EVENT_ID}/sales/`)

async function scan(code: string) {
  const input = await screen.findByLabelText('Ticket code')
  fireEvent.change(input, { target: { value: `  ${code} ` } })
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }))
  return input
}

describe('DoorPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    authStore.clear()
  })

  it('shows another organizer’s event as not found', async () => {
    signIn({ id: 'org-2', role: 'organizer' })
    open(() => ({}))

    expect(
      await screen.findByRole('heading', { name: 'No such event.' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Ticket code')).not.toBeInTheDocument()
  })

  it('sends the trimmed code and shows the seat when admitted', async () => {
    open(() => ({
      section: 'Stalls',
      row_label: 'B',
      seat_number: 7,
      attendee_name: 'Ana Ruiz',
    }))
    const input = await scan('K7QM-4XPD-9TRB')

    const panel = await screen.findByRole('status')
    expect(within(panel).getByText('Admitted')).toBeInTheDocument()
    expect(within(panel).getByText('Stalls, row B, seat 7')).toBeInTheDocument()
    expect(within(panel).getByText('Ana Ruiz')).toBeInTheDocument()
    expect(within(panel).getByText('K7QM-4XPD-9TRB')).toBeInTheDocument()
    expect(screen.getByText('Last scans on this device')).toBeInTheDocument()
    expect(apiFetch).toHaveBeenCalledWith(`/events/${EVENT_ID}/check-ins/`, {
      method: 'POST',
      body: { code: 'K7QM-4XPD-9TRB' },
    })
    expect(input).toHaveValue('')
  })

  it("shows the server's reason when a ticket is refused", async () => {
    const reason = 'Already checked in on Sat 5 Dec, 19:24.'
    open(() => {
      throw new ApiError(409, reason, { detail: reason })
    })
    await scan('HV2N-8CQE-5WRT')

    const panel = await screen.findByRole('alert')
    expect(within(panel).getByText('Not admitted')).toBeInTheDocument()
    expect(within(panel).getByText('HV2N-8CQE-5WRT')).toBeInTheDocument()
    expect(within(panel).getByText(reason)).toBeInTheDocument()
  })

  it.each([0, 429, 503])(
    'does not call a ticket refused when the check failed (%i)',
    async (status) => {
      open(() => {
        throw new ApiError(status, 'No answer.')
      })
      await scan('HV2N-8CQE-5WRT')

      const panel = await screen.findByRole('alert')
      expect(within(panel).getByText('Not checked')).toBeInTheDocument()
      expect(within(panel).getByText(/scan the ticket again/)).toBeVisible()
      expect(screen.queryByText('Not admitted')).not.toBeInTheDocument()
    },
  )

  it('shows how many of the tickets still held are in', async () => {
    open(() => ({}))

    expect(await screen.findByText('1 / 2 in')).toBeInTheDocument()
  })

  it('counts an admission without reloading the sales report', async () => {
    open(() => ({ section: 'Stalls', row_label: 'B', seat_number: 7 }))
    await screen.findByText('1 / 2 in')
    expect(sales()).toHaveLength(1)

    await scan('K7QM-4XPD-9TRB')

    expect(await screen.findByText('2 / 2 in')).toBeInTheDocument()
    expect(sales()).toHaveLength(1)
  })
})
