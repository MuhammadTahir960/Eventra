import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { eventItem, page } from '@/test/render-page'
import { HomePage } from './HomePage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const MUSIC = {
  id: 'c1111111-1111-4111-8111-111111111111',
  name: 'Gigs',
  slug: 'gigs',
  icon: 'music',
  sort_order: 1,
  admin_only: false,
}
const SPORT = {
  ...MUSIC,
  id: 'c2222222-2222-4222-8222-222222222222',
  name: 'Match days',
  icon: 'football',
  admin_only: true,
}
const PLAIN = eventItem('e1', 'Open Mic')
const PICTURED = eventItem('e2', 'The Glass Orchard', {
  photo: 'https://media.example/orchard.webp',
})

function Address() {
  const { pathname, search } = useLocation()
  return <output>{pathname + search}</output>
}

function show(events: object[], matches: object[] = []) {
  vi.mocked(apiFetch).mockImplementation(async (path, options = {}) => {
    if (path === '/categories/') return page([MUSIC, SPORT])
    if (path === '/events/locations/')
      return [{ country: 'PK', city: 'Lahore' }]
    if (path === '/events/')
      return page(
        options.query?.event_type === 'sports_match' ? matches : events,
      )
    return page([])
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="*" element={<Address />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('HomePage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('leads with the soonest event that has a photo, then the rest', async () => {
    show([PLAIN, PICTURED])
    const section = within(screen.getByRole('region', { name: 'Coming up' }))
    await section.findByText('The Glass Orchard')
    expect(
      section.getAllByRole('heading', { level: 3 }).map((h) => h.textContent),
    ).toEqual(['The Glass Orchard', 'Open Mic'])
  })

  it('has no matches section without matches, and says when nothing is on', async () => {
    show([])
    expect(
      await screen.findByRole('heading', { name: 'Nothing on sale yet.' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Matches' }),
    ).not.toBeInTheDocument()
  })

  it('links each photo to its category, under the name admins gave it', async () => {
    show([PLAIN])
    const mosaic = within(
      screen.getByRole('navigation', { name: 'Popular categories' }),
    )
    expect(await mosaic.findByRole('link', { name: 'Gigs' })).toHaveAttribute(
      'href',
      `/events?category=${MUSIC.id}`,
    )
    expect(mosaic.getByRole('link', { name: 'Match days' })).toHaveAttribute(
      'href',
      '/sports',
    )
    // Not a category here (yet): still leads somewhere useful
    expect(mosaic.getByRole('link', { name: 'Food & Drink' })).toHaveAttribute(
      'href',
      '/events',
    )
  })

  it('leaves sport out of the categories to browse', async () => {
    show([PLAIN])
    const browse = await screen.findByRole('region', {
      name: 'Browse by category',
    })
    expect(
      within(browse)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Gigs'])
  })

  it('opens the events page filtered by what was searched', async () => {
    show([PLAIN])
    await screen.findByRole('option', { name: 'Lahore' })
    fireEvent.change(screen.getByLabelText('Event or venue'), {
      target: { value: ' jazz ' },
    })
    fireEvent.change(screen.getByLabelText('City'), {
      target: { value: 'PK:Lahore' },
    })
    fireEvent.change(screen.getByLabelText('Date'), {
      target: { value: 'weekend' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(
      await screen.findByText(
        '/events?q=jazz&country=PK&city=Lahore&dates=weekend',
      ),
    ).toBeInTheDocument()
  })
})
