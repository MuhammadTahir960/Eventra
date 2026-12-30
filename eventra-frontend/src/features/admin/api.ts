import {
  type QueryKey,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { apiFetch } from '@/lib/api-client'
import { usePagedList } from '@/lib/pagination'
import { seatingApi } from '@/features/seating/api'
import type { Layout } from '@/features/seating/map/core'
import type { League, Sport, Team, Venue } from '@/features/catalog/types'
import type { SessionUser } from '@/features/auth/auth-store'
import type { EventItem } from '@/features/events/types'
import type { Payout, VenueRequest } from '@/features/organizer/api'

// An admin action refreshes the admin lists and what else it `touches`, also
// when it's refused: what the admin sees may be out of date
function useAdminAction<TVars, TResult>(
  touches: QueryKey,
  request: (vars: TVars) => Promise<TResult>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['admin'] })
      void client.invalidateQueries({ queryKey: touches })
    },
  })
}

// ---------- reviewing events ----------

export const useApproveEvent = () =>
  useAdminAction(['events'], ({ id, updated_at }: EventItem) =>
    // The version the admin saw: 412 if the event changed since
    apiFetch<EventItem>(`/admin/events/${id}/approve/`, {
      method: 'POST',
      headers: { 'If-Match': `"${updated_at}"` },
    }),
  )

export const useRejectEvent = () =>
  useAdminAction(['events'], ({ id, reason }: { id: string; reason: string }) =>
    apiFetch<EventItem>(`/admin/events/${id}/reject/`, {
      method: 'POST',
      body: { reason },
    }),
  )

// Re-queues refunds that failed after a cancellation (202, runs in Celery)
export const useRetryRefunds = () =>
  useAdminAction(['events'], (id: string) =>
    apiFetch<void>(`/admin/events/${id}/retry-refunds/`, { method: 'POST' }),
  )

// ---------- payouts ----------

// Creates the payout and starts settling it in one step
export const usePayOut = () =>
  useAdminAction(['sales'], (eventId: string) =>
    apiFetch<Payout>(`/admin/events/${eventId}/payouts/`, { method: 'POST' }),
  )

export const useRetryPayout = () =>
  useAdminAction(['sales'], (id: string) =>
    apiFetch<Payout>(`/admin/payouts/${id}/settle/`, { method: 'POST' }),
  )

// Refunds every buyer a share of what they paid (an event that was cut
// short). Allowed once per event, before the payout.
export const useRefundPart = () =>
  useAdminAction(
    ['sales'],
    ({ eventId, percent }: { eventId: string; percent: number }) =>
      apiFetch<{ refunds: number; amount: string }>(
        `/admin/events/${eventId}/partial-refunds/`,
        { method: 'POST', body: { percent } },
      ),
  )

// ---------- venue requests ----------

// Fulfil means the admin has created the venue; reject takes a note saying why
export const useReviewVenueRequest = (id: string) =>
  useAdminAction(
    ['venue-requests'],
    ({ action, notes }: { action: 'fulfil' | 'reject'; notes: string }) =>
      apiFetch<VenueRequest>(`/venue-requests/${id}/${action}/`, {
        method: 'POST',
        body: action === 'reject' ? { admin_notes: notes } : undefined,
      }),
  )

// ---------- users ----------

export interface AdminUserFilters {
  search: string
  role: SessionUser['role'] | ''
  page: number
}

// Admins never see another person's email, gender or payout details here
export type AdminUser = Omit<
  SessionUser,
  'email' | 'gender' | 'payout_account' | 'is_demo'
> & {
  is_active: boolean
}

export function useAdminUsers(filters: AdminUserFilters) {
  return usePagedList<AdminUser>(['admin', 'users', filters], '/admin/users/', {
    search: filters.search.trim(),
    role: filters.role,
    page: filters.page,
  })
}

// ---------- venues ----------

// The backend lists trashed venues to admins only
export function useTrashedVenues(page: number, enabled: boolean) {
  return usePagedList<Venue>(
    ['admin', 'venues', 'trash', page],
    '/venues/',
    { include_inactive: true, is_active: false, page },
    { enabled },
  )
}

// Creates a venue, or edits the one with this id
export const useSaveVenue = (id?: string) =>
  useAdminAction(['catalog', 'venues'], (body: Record<string, unknown>) =>
    apiFetch<Venue>(id ? `/venues/${id}/` : '/venues/', {
      method: id ? 'PATCH' : 'POST',
      body,
    }),
  )

// Refused (409) while the venue has events that haven't finished
export const useTrashVenue = () =>
  useAdminAction(['catalog', 'venues'], (id: string) =>
    apiFetch<void>(`/venues/${id}/`, { method: 'DELETE' }),
  )

// Refused (409) while an active venue of that name is in the same city
export const useRestoreVenue = () =>
  useAdminAction(['catalog', 'venues'], (id: string) =>
    apiFetch<Venue>(`/venues/${id}/restore/`, { method: 'POST' }),
  )

// Refused (409) once the venue has held an event
export const useDeleteVenueForever = () =>
  useAdminAction(['catalog', 'venues'], (id: string) =>
    apiFetch<void>(`/venues/${id}/`, {
      method: 'DELETE',
      query: { hard: true },
    }),
  )

// ---------- seat maps ----------

export const useCreateLayout = (venueId: string) =>
  useAdminAction(
    ['venues', venueId, 'layouts'],
    // A copy's layout is still loading when it's asked for
    async ({
      name,
      layout,
    }: {
      name: string
      layout: Layout | Promise<Layout>
    }) => seatingApi.createLayout(venueId, name, await layout),
  )

export const useSaveLayout = (venueId = '', layoutId = '') =>
  useAdminAction(
    ['venues', venueId, 'layouts'],
    ({
      version,
      ...changes
    }: {
      name: string
      layout: Layout
      version: string
    }) => seatingApi.saveLayout(venueId, layoutId, changes, version),
  )

export const useDeleteLayout = (venueId: string) =>
  useAdminAction(['venues', venueId, 'layouts'], (id: string) =>
    seatingApi.deleteLayout(venueId, id),
  )

// ---------- sports ----------

export const useAddSport = () =>
  useAdminAction(['catalog', 'sports'], (name: string) =>
    apiFetch<Sport>('/sports/', { method: 'POST', body: { name } }),
  )

export type ClubKind = 'leagues' | 'teams'

export const useAddClub = (kind: ClubKind) =>
  useAdminAction(
    ['catalog', kind],
    (body: { name: string; sport: string; logo?: File }) =>
      apiFetch<League | Team>(`/${kind}/`, { method: 'POST', body }),
  )

export const useReplaceLogo = (kind: ClubKind) =>
  useAdminAction(
    ['catalog', kind],
    ({ id, logo }: { id: string; logo: File }) =>
      apiFetch<League | Team>(`/${kind}/${id}/`, {
        method: 'PATCH',
        body: { logo },
      }),
  )
