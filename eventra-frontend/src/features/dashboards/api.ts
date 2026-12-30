import type { EventLocation } from '@/features/events/types'
import type { Role } from '@/features/auth/auth-store'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api-client'
import { type Page, usePagedList } from '@/lib/pagination'
import type { EventStatus } from '@/features/events/types'

export type Scope = 'organizer' | 'admin'

// Every amount is a decimal string in the row's `currency`; totals are never
// added across currencies
export interface MoneyRow {
  currency: string
  tickets: number
  gross: string
  refunded: string
  share: string
  paid_out: string
  ready: string
  held: string
  // Admin only: Eventra's cut, settled and still to come
  earned?: string
  to_come?: string
}

export interface TicketTotals {
  sold: number
  free: number
  events: number
  attended: number
  // Out of tickets for completed events; null before any event has completed
  attended_percent: number | null
}

export interface EventBrief {
  id: string
  title: string
  start_datetime: string
  time_zone: string
  venue_name: string
  city: string
}

export interface SoldCounts {
  tickets_sold: number
  capacity: number
}

export interface UpcomingEvent extends EventBrief, SoldCounts {
  status: EventStatus
  door_opens_at: string
  league: string
  // A Partner's name; empty when the organizer (or Eventra) is paid
  payee: string
  is_free: boolean
}

export interface DailyTickets {
  date: string
  tickets: number
}

interface Dashboard {
  tickets: TicketTotals
  money: MoneyRow[]
  upcoming: UpcomingEvent[]
  daily_tickets: DailyTickets[]
  locations: EventLocation[]
}

// Payouts ready to send, per currency (amounts are never summed across them)
export type ReadyPayouts = {
  currency: string
  payouts: number
  amount: string
}[]

// One booking: tickets still held, their tiers, what they cost
export interface LatestSale {
  booking_id: string
  bought_at: string
  event_id: string
  event_title: string
  tickets: number
  tiers: string[]
  amount: string
  currency: string
}

export interface OrganizerDashboard extends Dashboard {
  latest_sales: LatestSale[]
  attention: {
    sent_back: number
    starting_soon: (EventBrief & SoldCounts & { door_opens_at: string })[]
    payouts_ready: ReadyPayouts
  }
}

export interface AuditEntry {
  id: string
  created_at: string
  actor_name: string
  actor_username: string
  action: string
  action_label: string
  target_type: 'event' | 'venue' | 'venue_request' | 'user'
  target_id: string
  target_name: string
  person_name: string
  details: Record<string, string | number | boolean>
}

export interface AdminDashboard extends Dashboard {
  attention: {
    in_review: number
    oldest_in_review: string | null
    review_urgent: EventBrief[]
    failed_refunds: {
      event_id: string
      title: string
      refunds: number
      amount: string
      currency: string
    }[]
    payouts_ready: ReadyPayouts
    payment_problems: number
    venue_requests: number
    oldest_venue_request: string | null
  }
  events_by_status: Partial<Record<EventStatus, number>>
  users_by_role: Partial<Record<Role, number>>
  joined_recently: number
  recent_actions: AuditEntry[]
}

export function useOrganizerDashboard() {
  return useQuery({
    queryKey: ['organizer', 'dashboard'],
    queryFn: ({ signal }) =>
      apiFetch<OrganizerDashboard>('/organizer/dashboard/', { signal }),
  })
}

export function useAdminDashboard() {
  return useQuery({
    queryKey: ['admin', 'dashboard'],
    queryFn: ({ signal }) =>
      apiFetch<AdminDashboard>('/admin/dashboard/', { signal }),
  })
}

export type PayoutState =
  | 'settled'
  | 'processing'
  | 'pending'
  | 'failed'
  | 'ready'
  | 'waiting'
  | 'eventra'
  | 'free'
  | 'nothing'

export interface CompletedEvent extends SoldCounts {
  id: string
  title: string
  start_datetime: string
  time_zone: string
  city: string
  country: string
  currency: string
  gross_revenue: string
  net_amount: string
  // Tickets still held (not refunded): what `attended` is out of
  tickets_kept: number
  attended: number
  payout_status: PayoutState
  settled_at: string | null
  // Admin only
  payee?: string
  platform_fee?: string
}

export interface CompletedFilters {
  country: string
  city: string
  limit: number
}

// First 10, then 5 more at a time (the limit grows; one request per step)
export function useCompletedEvents(scope: Scope, filters: CompletedFilters) {
  return useQuery({
    queryKey: [scope, 'completed-events', filters],
    queryFn: ({ signal }) =>
      apiFetch<Page<CompletedEvent>>(`/${scope}/events/completed/`, {
        query: {
          limit: filters.limit,
          country: filters.country || undefined,
          city: filters.city || undefined,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
  })
}

export interface AuditFilters {
  page: number
  search: string
  action: string
}

export function useAuditLog(filters: AuditFilters) {
  return usePagedList<AuditEntry>(
    ['admin', 'audit-log', filters],
    '/admin/audit-log/',
    {
      page: filters.page,
      search: filters.search || undefined,
      action: filters.action || undefined,
    },
  )
}
