import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GridRows, Layout } from '@/features/seating/map/core'
import { ApiError, apiFetch, type RequestOptions } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { LayoutEditorPage } from './LayoutEditorPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))
// Leaflet needs a real browser; the page is tested through its list and fields
vi.mock('@/features/seating/map/VenueMap', () => ({ default: () => null }))

const VENUE_ID = '11111111-1111-4111-8111-111111111111'
const LAYOUT_ID = '22222222-2222-4222-8222-222222222222'
const URL = `/venues/${VENUE_ID}/layouts/${LAYOUT_ID}/`
const STALLS: GridRows = {
  id: 's1',
  name: 'Stalls',
  kind: 'rows',
  shape: 'grid',
  rows: [['A', 4]],
  x: 0,
  y: 0,
  rot: 0,
  rowGap: 10,
  seatGap: 10,
}
const SAVED = {
  id: LAYOUT_ID,
  name: 'Theatre',
  layout: { elements: [STALLS] },
  updated_at: '2026-12-25T10:00:00Z',
}

const save = vi.fn<(init: RequestOptions) => Promise<object>>()

async function open() {
  const view = renderPage(<LayoutEditorPage />, {
    url: `/admin/venues/${VENUE_ID}/layouts/${LAYOUT_ID}`,
    path: '/admin/venues/:id/layouts/:layoutId',
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Show the list' }))
  fireEvent.click(screen.getByRole('button', { name: /^Stalls/ }))
  return view
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

// What the last save sent
const sent = () =>
  (save.mock.calls.at(-1)![0].body as { layout: Layout }).layout
    .elements[0] as GridRows

describe('LayoutEditorPage', () => {
  beforeEach(() => {
    save.mockReset().mockResolvedValue({ ...SAVED, updated_at: 'v2' })
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path !== URL) return page([])
      return init?.method === 'PATCH' ? save(init) : SAVED
    })
  })
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('saves an edit against the version it opened, and undoes one', async () => {
    await open()
    expect(screen.getByLabelText('Seat map name')).toHaveValue('Theatre')

    const name = screen.getByLabelText('Section name')
    fireEvent.change(name, { target: { value: 'Circle' } })
    press('Save seat map')
    expect(await screen.findByText(/^Saved\./)).toBeInTheDocument()
    expect(sent().name).toBe('Circle')
    expect(save.mock.calls[0][0].headers).toEqual({
      'If-Match': `"${SAVED.updated_at}"`,
    })

    press('Undo')
    expect(name).toHaveValue('Stalls')
  })

  it.each([
    ['mistyped', 'not-an-id'],
    ['unknown', LAYOUT_ID],
  ])('says a %s address has no seat map', async (_, layoutId) => {
    vi.mocked(apiFetch).mockRejectedValue(new ApiError(404, 'Not found.'))
    renderPage(<LayoutEditorPage />, {
      url: `/admin/venues/${VENUE_ID}/layouts/${layoutId}`,
      path: '/admin/venues/:id/layouts/:layoutId',
    })
    expect(
      await screen.findByRole('heading', { name: 'No such seat map.' }),
    ).toBeInTheDocument()
  })

  it('moves the selection with the arrow keys, as one undo step', async () => {
    await open()
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    fireEvent.keyDown(document.body, { key: 'ArrowDown', shiftKey: true })
    // Typing in a field moves the cursor, not the section
    fireEvent.keyDown(screen.getByLabelText('Section name'), {
      key: 'ArrowRight',
    })
    press('Save seat map')
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(sent()).toMatchObject({ x: 1, y: 10 })

    press('Undo')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('keeps the edits when another admin saved first, and asks before leaving', async () => {
    save.mockRejectedValue(new ApiError(412, 'Someone else changed this.'))
    const { router } = await open()
    fireEvent.change(screen.getByLabelText('Section name'), {
      target: { value: 'Circle' },
    })
    press('Save seat map')
    expect(
      await screen.findByText('Someone else changed this.'),
    ).toBeInTheDocument()

    act(() => void router.navigate('/admin'))
    fireEvent.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(screen.getByLabelText('Section name')).toHaveValue('Circle')
  })

  it('still counts a change made while a save is running as unsaved', async () => {
    let finish!: (saved: object) => void
    save.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await open()
    const name = screen.getByLabelText('Section name')
    fireEvent.change(name, { target: { value: 'Circle' } })
    press('Save seat map')
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()

    fireEvent.change(name, { target: { value: 'Balcony' } })
    await act(async () => finish({ ...SAVED, updated_at: 'v2' }))
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save seat map' })).toBeEnabled()
    expect(sent().name).toBe('Circle')
  })
  it('keeps rows and chairs within what the server accepts', async () => {
    const table = {
      id: 't1',
      name: 'Table 1',
      kind: 'table',
      chairs: 8,
      x: 0,
      y: 0,
      r: 10,
    }
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path !== URL) return page([])
      return init?.method === 'PATCH'
        ? save(init)
        : { ...SAVED, layout: { elements: [STALLS, table] } }
    })
    await open()
    const type = (label: string, value: string) => {
      const field = screen.getByLabelText(label)
      fireEvent.change(field, { target: { value } })
      fireEvent.blur(field)
      return field
    }
    expect(type('Seats per row', '9000')).toHaveValue(500)
    expect(type('Rows', '9000')).toHaveValue(200)
    fireEvent.click(screen.getByRole('button', { name: /^Table 1/ }))
    expect(type('Chairs', '31')).toHaveValue(30)
  })
})
