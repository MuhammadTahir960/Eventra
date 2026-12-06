import { describe, expect, it, vi } from 'vitest'
import { apiFetch } from './api-client'
import { fetchAllPages, listParams } from './pagination'

vi.mock('./api-client', () => ({ apiFetch: vi.fn() }))

describe('listParams', () => {
  it('leaves out empty values and the first page', () => {
    expect(
      listParams({ q: '', role: false, page: 1, selected: null, tab: 'paid' }),
    ).toEqual({ tab: 'paid' })
    expect(listParams({ q: 'gala', page: 3, selected: 'e1' })).toEqual({
      q: 'gala',
      page: '3',
      selected: 'e1',
    })
  })
})

describe('fetchAllPages', () => {
  it('asks for every page after the first together, and keeps their order', async () => {
    // 120 rows, 50 a page
    vi.mocked(apiFetch).mockImplementation(async (_path, options = {}) => {
      const page = Number(options.query?.page)
      const size = page === 3 ? 20 : 50
      return {
        count: 120,
        results: Array.from({ length: size }, (_, i) => `${page}-${i}`),
      }
    })

    const rows = await fetchAllPages<string>('/venues/')

    expect(rows).toHaveLength(120)
    expect([rows[0], rows[50], rows[119]]).toEqual(['1-0', '2-0', '3-19'])
    expect(
      vi.mocked(apiFetch).mock.calls.map(([, o]) => o?.query?.page),
    ).toEqual([1, 2, 3])
  })

  it('stops at the first page when the list is empty', async () => {
    vi.mocked(apiFetch).mockReset().mockResolvedValue({ count: 0, results: [] })
    expect(await fetchAllPages('/venues/')).toEqual([])
    expect(apiFetch).toHaveBeenCalledTimes(1)
  })
})
