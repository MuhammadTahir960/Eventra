import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api-client'
import { MINUTE_MS } from '@/lib/constants'
import { countryName } from '@/lib/format'
import { fetchAllPages } from '@/lib/pagination'
import type {
  Category,
  Country,
  League,
  Partner,
  Sport,
  Team,
  Venue,
} from './types'

// Reference data changes rarely, so keep it fresh for 5 minutes
const REFERENCE_STALE_MS = 5 * MINUTE_MS

// Reference lists for pickers and admin pages, with a by-id map for the pages
// that open one item (events carry their own venue, category and teams).
function toMap<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]))
}

// Every row of a list endpoint
const wholeList = <T>(name: string) => ({
  queryKey: ['catalog', name],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    fetchAllPages<T>(`/${name}/`, {}, signal),
  staleTime: REFERENCE_STALE_MS,
})

export function useVenues() {
  return useQuery({
    ...wholeList<Venue>('venues'),
    select: (venues) => ({ list: venues, byId: toMap(venues) }),
  })
}

// The list only changes with a deploy
export function useCountries() {
  return useQuery({
    queryKey: ['catalog', 'countries'],
    queryFn: ({ signal }) => apiFetch<Country[]>('/countries/', { signal }),
    staleTime: Infinity,
    select: (countries) =>
      countries
        .map((country) => ({ ...country, name: countryName(country.code) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
  })
}

export function useCategories() {
  return useQuery({
    ...wholeList<Category>('categories'),
    select: (categories) => ({
      list: [...categories].sort((a, b) => a.sort_order - b.sort_order),
      byId: toMap(categories),
    }),
  })
}

// Only sports matches need these, so callers can switch them off
export function useTeams(enabled = true) {
  return useQuery({
    ...wholeList<Team>('teams'),
    enabled,
    select: toMap,
  })
}

// Admins only: the payees an admin-listed event can pay
export function usePartners(enabled = true) {
  return useQuery({
    queryKey: ['catalog', 'partners'],
    queryFn: ({ signal }) =>
      apiFetch<Partner[]>('/admin/partners/', { signal }),
    staleTime: REFERENCE_STALE_MS,
    enabled,
  })
}

export function useLeagues(enabled = true) {
  return useQuery({
    ...wholeList<League>('leagues'),
    enabled,
    select: toMap,
  })
}

export function useSports() {
  return useQuery({
    ...wholeList<Sport>('sports'),
  })
}
