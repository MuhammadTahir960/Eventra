import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authStore } from '@/features/auth/auth-store'
import { apiFetch } from '@/lib/api-client'
import { DAY_MS } from '@/lib/constants'
import { page, renderPage, signIn } from '@/test/render-page'
import { CreateEventPage } from './CreateEventPage'

// jsdom has no canvas; the map itself is tested through its core
vi.mock('@/features/seating/map/VenueMap', () => ({
  default: ({ label }: { label: string }) => (
    <div role="img" aria-label={label} />
  ),
}))
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const VENUE = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'The Lantern Theatre',
  address: '48 Quay Street',
  city: 'Riverside',
  country: 'GB',
  time_zone: 'Europe/London',
  capacity: 2,
  photo: null,
}
const LAYOUT = {
  id: '44444444-4444-4444-8444-444444444444',
  venue: VENUE.id,
  name: 'Theatre',
  seat_total: 2,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  layout: {
    elements: [
      {
        id: 'e1',
        kind: 'rows',
        shape: 'grid',
        name: 'Stalls',
        rows: [['A', 2]],
        x: 0,
        y: 0,
        rot: 0,
        rowGap: 10,
        seatGap: 10,
      },
    ],
  },
}

function Landing() {
  const { pathname, search } = useLocation()
  return <p>{pathname + search}</p>
}

function serve({ status = 'pending_approval', failSeatsOnce = false } = {}) {
  let failSeats = failSeatsOnce
  vi.mocked(apiFetch).mockImplementation(async (path, options) => {
    if (options?.method === 'POST') {
      if (path === '/events/') return { id: 'e9', status }
      if (path === '/events/e9/seats/' && failSeats) {
        failSeats = false
        throw new Error('No connection.')
      }
      return { id: 't9' }
    }
    if (path === '/admin/partners/') return []
    if (path === '/categories/')
      return page([{ id: 'c1', name: 'Music', admin_only: false }])
    if (path === '/venues/') return page([VENUE])
    if (path === `/venues/${VENUE.id}/layouts/`) return [LAYOUT]
    if (path === `/venues/${VENUE.id}/layouts/${LAYOUT.id}/`) return LAYOUT
    if (path === '/countries/')
      return [{ code: 'GB', time_zones: ['Europe/London'], currency: 'GBP' }]
    return page([])
  })
  return renderPage(
    <>
      <Routes>
        <Route path="/" element={<CreateEventPage />} />
        <Route path="*" element={<Landing />} />
      </Routes>
      <Toaster />
    </>,
  )
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

// Goes through all four steps and sends the event in
async function submit(button: string) {
  fireEvent.click(
    await screen.findByRole('button', { name: /The Lantern Theatre/ }),
  )
  const next = screen.getByRole('button', { name: 'Continue to details' })
  await waitFor(() => expect(next).toBeEnabled())
  fireEvent.click(next)
  await screen.findByRole('option', { name: 'Music' })
  const day = new Date(Date.now() + 30 * DAY_MS).toISOString().slice(0, 10)
  type(/^Title/, 'Winter Jazz Night')
  type(/^Category/, 'c1')
  type(/^Description/, 'Small-band jazz.')
  type(/^Starts/, `${day}T18:00`)
  type(/^Ends/, `${day}T20:00`)
  press('Continue to ticket tiers')
  type(/^Tier name/, 'Standard')
  type(/^Price/, '20')
  fireEvent.change(screen.getByLabelText(/^Stalls/), {
    target: {
      value:
        screen.getByLabelText<HTMLSelectElement>(/^Stalls/).options[1].value,
    },
  })
  press('Continue to review and submit')
  press(button)
}

describe('CreateEventPage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
    authStore.clear()
  })

  it('needs a venue with a seat map before the details', async () => {
    serve()
    const next = await screen.findByRole('button', {
      name: 'Continue to details',
    })
    expect(next).toBeDisabled()

    fireEvent.click(
      await screen.findByRole('button', { name: /The Lantern Theatre/ }),
    )
    await waitFor(() => expect(next).toBeEnabled())
    expect(
      screen.getByRole('button', { name: /Theatre\s*2 places/ }),
    ).toHaveAttribute('aria-current', 'true')
    expect(
      await screen.findByRole('img', { name: 'Seat map: Theatre' }),
    ).toBeInTheDocument()
  })

  it('asks before a started event is lost, not before an untouched one', async () => {
    const { router } = serve()
    const isBlocked = () => {
      const unload = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(unload)
      return unload.defaultPrevented
    }
    fireEvent.click(
      await screen.findByRole('button', { name: /The Lantern Theatre/ }),
    )
    const next = screen.getByRole('button', { name: 'Continue to details' })
    await waitFor(() => expect(next).toBeEnabled())
    fireEvent.click(next)
    expect(isBlocked()).toBe(false)
    type(/^Title/, 'Half typed')
    expect(isBlocked()).toBe(true)

    act(() => void router.navigate('/organizer'))
    expect(
      await screen.findByRole('alertdialog', { name: 'Leave without saving?' }),
    ).toBeInTheDocument()
  })

  it('stays on a step until its own fields are filled in', async () => {
    serve()
    fireEvent.click(
      await screen.findByRole('button', { name: /The Lantern Theatre/ }),
    )
    const next = screen.getByRole('button', { name: 'Continue to details' })
    await waitFor(() => expect(next).toBeEnabled())
    fireEvent.click(next)
    expect(screen.getByText('What is it, and when?')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue to ticket tiers' }),
    )
    expect(await screen.findAllByText('Enter a title.')).not.toHaveLength(0)
    // Still on Details: the tiers step only opens once these are fixed
    expect(screen.getByText('What is it, and when?')).toBeInTheDocument()
    expect(screen.queryByText('Prices and seats')).not.toBeInTheDocument()
  })

  it('opens the submitted event in My events and says what happens next', async () => {
    signIn({ role: 'organizer' })
    serve()
    await submit('Submit for review')
    expect(
      await screen.findByText('/organizer/events?view=all&selected=e9'),
    ).toBeInTheDocument()
    expect(await screen.findByText('Event submitted')).toBeInTheDocument()
    expect(
      screen.getByText('It goes on sale once an admin approves it.'),
    ).toBeInTheDocument()
  })

  it("opens an admin's event, already on sale, in Events", async () => {
    signIn({ role: 'admin' })
    serve({ status: 'approved' })
    await submit('Create event')
    expect(
      await screen.findByText('/admin/events?view=all&selected=e9'),
    ).toBeInTheDocument()
    expect(await screen.findByText('Event created')).toBeInTheDocument()
  })

  it('stays on the form when a step fails, and finishes on Retry', async () => {
    signIn({ role: 'organizer' })
    serve({ failSeatsOnce: true })
    await submit('Submit for review')
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByText(/Retry to finish/)).toBeInTheDocument()
    fireEvent.click(retry)
    expect(
      await screen.findByText('/organizer/events?view=all&selected=e9'),
    ).toBeInTheDocument()
  })
})
