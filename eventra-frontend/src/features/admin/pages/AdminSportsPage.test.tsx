import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { AdminSportsPage } from './AdminSportsPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const FOOTBALL = { id: 'sport-1', name: 'Football' }
const club = (id: string, name: string) => ({
  id,
  name,
  sport: FOOTBALL.id,
  logo: null,
})

function serve() {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path === '/sports/') return page([FOOTBALL])
    if (path === '/leagues/') return page([club('l1', 'Riverside League')])
    if (path === '/teams/')
      return page([club('t1', 'Riverside FC'), club('t2', 'Northgate United')])
    return {}
  })
  renderPage(<AdminSportsPage />)
}

describe('AdminSportsPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('counts each sport’s leagues and teams', async () => {
    serve()
    expect(
      await screen.findByRole('button', {
        name: /Football.*1 league · 2 teams/,
      }),
    ).toBeInTheDocument()
  })

  it('adds a team to the open sport, but not without a name', async () => {
    serve()
    fireEvent.click(
      await screen.findByRole('button', {
        name: /Football.*1 league · 2 teams/,
      }),
    )
    expect(screen.getByText('Northgate United')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add team' }))
    expect(screen.getByText('Enter a name for the team.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Team name'), {
      target: { value: '  Harbour Town  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add team' }))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/teams/', {
        method: 'POST',
        body: expect.any(FormData),
      }),
    )
    const body = vi
      .mocked(apiFetch)
      .mock.calls.find(
        ([path, options]) => path === '/teams/' && options?.method,
      )?.[1]?.body as FormData
    expect(Object.fromEntries(body)).toEqual({
      name: 'Harbour Town',
      sport: FOOTBALL.id,
    })
  })
})
