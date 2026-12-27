import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSelection } from './use-selection'

const IDS = ['a', 'b', 'c']

function setup(url = '/list') {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
  )
  return renderHook(
    () => ({
      ...useSelection(IDS, (id) => id),
      search: useLocation().search,
    }),
    { wrapper },
  )
}

function wideScreen(wide: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: wide }))
}

describe('useSelection', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('selects nothing on a phone until an item is opened', () => {
    wideScreen(false)
    const { result } = setup()
    expect(result.current).toMatchObject({ selected: null, open: false })

    act(() => result.current.select('b'))
    expect(result.current).toMatchObject({ selected: 'b', open: true })
    expect(result.current.search).toBe('?selected=b')

    act(() => result.current.select(null))
    expect(result.current).toMatchObject({ selected: null, open: false })
    expect(result.current.search).toBe('')
  })

  it('shows the first item on a wide screen', () => {
    wideScreen(true)
    const { result } = setup()
    expect(result.current).toMatchObject({ selected: 'a', open: false })
  })

  it.each([true, false])('opens nothing for an id not in the list', (wide) => {
    wideScreen(wide)
    const { result } = setup('/list?selected=zzz')
    expect(result.current).toMatchObject({ selected: null, open: false })
  })

  it('closes a panel opened from the list by going back to the list', async () => {
    wideScreen(false)
    const { result } = setup('/list?status=sent')
    act(() => result.current.select('b'))
    // Moving on in place (to the next listing) keeps the way back
    act(() => result.current.select('c', { replace: true }))

    await act(async () => result.current.close())
    expect(result.current).toMatchObject({ selected: null, open: false })
    expect(result.current.search).toBe('?status=sent')
  })

  it('closes a linked-to panel without leaving the page', () => {
    wideScreen(false)
    const { result } = setup('/list?selected=b')
    act(() => result.current.close())
    expect(result.current).toMatchObject({ selected: null, open: false })
    expect(result.current.search).toBe('')
  })

  it('keeps the item on show when its row leaves the list', () => {
    wideScreen(true)
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/list?selected=b']}>
        {children}
      </MemoryRouter>
    )
    const { result, rerender } = renderHook(
      ({ items }) => useSelection(items, (id) => id),
      { wrapper, initialProps: { items: IDS } },
    )
    expect(result.current.chosen).toBe('b')

    // Another page of the list, without "b"
    rerender({ items: ['d', 'e'] })
    expect(result.current).toMatchObject({ selected: 'b', chosen: 'b' })
  })

  it('keeps other query parameters', () => {
    wideScreen(false)
    const { result } = setup('/list?status=pending')
    act(() => result.current.select('c'))
    expect(result.current.search).toBe('?status=pending&selected=c')
  })
})
