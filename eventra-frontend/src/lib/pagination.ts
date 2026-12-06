import {
  keepPreviousData,
  useQuery,
  type QueryKey,
} from '@tanstack/react-query'
import { apiFetch, type RequestOptions } from './api-client'

// DRF's PageNumberPagination envelope (page size 50 on this backend)
export interface Page<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

// Safety cap so a bug can never loop forever (20 pages = 1000 rows)
const MAX_PAGES = 20

// Loads every page of a list endpoint. Meant for small reference lists
// (venues, categories, teams) that the UI needs in full to look names up.
export async function fetchAllPages<T>(
  path: string,
  query: RequestOptions['query'] = {},
  signal?: AbortSignal,
): Promise<T[]> {
  const get = (page: number) =>
    apiFetch<Page<T>>(path, { query: { ...query, page }, auth: false, signal })
  // The first page gives the page count; the rest are asked for together
  const first = await get(1)
  const perPage = first.results.length || 1
  const pages = Math.min(MAX_PAGES, Math.ceil(first.count / perPage))
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, index) => get(index + 2)),
  )
  return [first, ...rest].flatMap((data) => data.results)
}

// Every paged list: numbered pages (Previous / Page 2 of 3 / Next), the
// current page staying on screen while the next one loads. `key` is the whole
// cache key (callers keep their own so invalidations still match); `query`
// holds the filters and `page`. `query` can be a
// function when part of it must be read at fetch time (the time now).
export function usePagedList<T>(
  key: QueryKey,
  path: string,
  query: RequestOptions['query'] | (() => RequestOptions['query']),
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      apiFetch<Page<T>>(path, {
        query: typeof query === 'function' ? query() : query,
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

// A list's state as URL search params: empty values and page 1 are left out,
// so the plain list keeps a plain URL; `selected` keeps the card on show
export function listParams(
  values: Record<string, string | number | false | null | undefined>,
): Record<string, string> {
  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === '' || value === false || value == null) continue
    if (key === 'page' && Number(value) <= 1) continue
    params[key] = String(value)
  }
  return params
}
