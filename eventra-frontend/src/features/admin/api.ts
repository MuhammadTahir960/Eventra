import {
  type QueryKey,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { apiFetch } from '@/lib/api-client'
import { usePagedList } from '@/lib/pagination'
import type { Venue } from '@/features/catalog/types'
import type { SessionUser } from '@/features/auth/auth-store'
import type { EventItem } from '@/features/events/types'

// An admin action refreshes the admin lists and what else it `touches`
function useAdminAction<TVars>(
  touches: QueryKey,
  request: (vars: TVars) => Promise<unknown>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['admin'] })
      void client.invalidateQueries({ queryKey: touches })
    },
  })
}

// ---------- reviewing events ----------

export const useApproveEvent = () =>
  useAdminAction(['events'], (id: string) =>
    apiFetch<EventItem>(`/admin/events/${id}/approve/`, { method: 'POST' }),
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

// ---------- users ----------

export interface AdminUserFilters {
  search: string
  role: SessionUser['role'] | ''
  page: number
}

export type AdminUser = SessionUser & { is_active: boolean; created_at: string }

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
