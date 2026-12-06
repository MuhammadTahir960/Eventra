import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api-client'
import { usePagedList } from '@/lib/pagination'
import type { SessionUser } from '@/features/auth/auth-store'
import type { EventItem } from '@/features/events/types'

// ---------- reviewing events ----------

function useAdminEventAction<TVars>(
  request: (vars: TVars) => Promise<unknown>,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['admin'] })
      void client.invalidateQueries({ queryKey: ['events'] })
    },
  })
}

export const useApproveEvent = () =>
  useAdminEventAction((id: string) =>
    apiFetch<EventItem>(`/admin/events/${id}/approve/`, { method: 'POST' }),
  )

export const useRejectEvent = () =>
  useAdminEventAction(({ id, reason }: { id: string; reason: string }) =>
    apiFetch<EventItem>(`/admin/events/${id}/reject/`, {
      method: 'POST',
      body: { reason },
    }),
  )

// Re-queues refunds that failed after a cancellation (202, runs in Celery)
export const useRetryRefunds = () =>
  useAdminEventAction((id: string) =>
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
