import { MINUTE_MS } from '@/lib/constants'
import {
  queryOptions,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAuth } from '@/features/auth/auth-store'
import { apiFetch } from '@/lib/api-client'
import { isUuid } from '@/lib/ids'
import { usePagedList, type Page } from '@/lib/pagination'
import { toApiQuery, startOfHourIso, type EventFilters } from './filters'
import type { EventItem, EventLocation, TicketTier } from './types'

export function useEvents(
  filters: EventFilters,
  options?: { enabled?: boolean },
) {
  // Stable for the life of the page so the query key doesn't change each render
  const nowIso = useMemo(() => startOfHourIso(), [])

  // The key stays per-hour, but the lower bound is the real now so events
  // that already started drop out
  return usePagedList<EventItem>(
    ['events', 'list', filters, nowIso],
    '/events/',
    () => toApiQuery(filters, new Date().toISOString()),
    options,
  )
}

export function useEventLocations() {
  return useQuery({
    queryKey: ['events', 'locations'],
    queryFn: ({ signal }) =>
      apiFetch<EventLocation[]>('/events/locations/', { signal }),
    staleTime: 5 * MINUTE_MS,
  })
}

// Owners, admins and ticket holders can see some non-public events, so after a
// reload wait for the saved session instead of asking as an anonymous visitor
function useSessionReady() {
  return useAuth().status === 'ready'
}

// An event a list on screen already holds (same fields as its own page)
function listedEvent(client: QueryClient, id: string | undefined) {
  const lists = client.getQueriesData<Page<EventItem>>({
    queryKey: ['events', 'list'],
  })
  for (const [, page] of lists) {
    const found = page?.results.find((event) => event.id === id)
    if (found) return found
  }
}

// Also asked by My tickets, one per event its tickets are for
export const eventQuery = (id: string) =>
  queryOptions({
    queryKey: ['events', 'detail', id],
    queryFn: ({ signal }) => apiFetch<EventItem>(`/events/${id}/`, { signal }),
    retry: false,
  })

// The id comes from the address bar, so check its shape before calling the API.
// Opened from a list, the page draws at once from the list's copy.
export function useEvent(id: string | undefined) {
  const ready = useSessionReady()
  const client = useQueryClient()
  return useQuery({
    ...eventQuery(id ?? ''),
    enabled: ready && isUuid(id),
    placeholderData: () => listedEvent(client, id),
  })
}

const ticketTiersQuery = (id: string) =>
  queryOptions({
    queryKey: ['events', 'tiers', id],
    queryFn: ({ signal }) =>
      apiFetch<TicketTier[]>(`/events/${id}/ticket-tiers/`, { signal }),
  })

export function useTicketTiers(id: string | undefined) {
  const ready = useSessionReady()
  return useQuery({
    ...ticketTiersQuery(id ?? ''),
    enabled: ready && isUuid(id),
  })
}

const HOVER_MS = 80
let hover: ReturnType<typeof setTimeout> | undefined

// Props for a link to an event's page. A pointer resting on it (or focus)
// starts loading the page's code and the ticket tiers before the click. Only
// the last link of a sweep counts: a request per row would use up the API's
// rate limit
export function useEventLink(id: string) {
  const client = useQueryClient()
  function prefetch() {
    clearTimeout(hover)
    hover = setTimeout(() => {
      void import('./pages/EventDetailPage')
      void client.prefetchQuery(ticketTiersQuery(id))
    }, HOVER_MS)
  }
  return {
    to: `/events/${id}`,
    onPointerEnter: prefetch,
    onFocus: prefetch,
  }
}
