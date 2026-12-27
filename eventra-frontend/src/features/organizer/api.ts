import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { apiFetch } from '@/lib/api-client'
import { isUuid } from '@/lib/ids'
import { usePagedList } from '@/lib/pagination'
import type { StatusTone } from '@/components/StatusBadge'
import type {
  EventItem,
  EventStatus,
  TicketTier,
} from '@/features/events/types'
import type { Ticket } from '@/features/tickets/api'
import type { PayoutState, Scope } from '@/features/dashboards/api'
import { DOOR_REFRESH_MS } from './constants'

// ---------- events ----------

// shortcut: first page only (50 events, newest first); add paging when an
// organizer can realistically have more
// The events page's two tabs (admin: every event; organizer: their own): the
// queue, first to start on top ("start,listed"), the rest newest first ("-listed")
const EVENT_LIST_PATH: Record<Scope, string> = {
  admin: '/events/',
  organizer: '/organizer/events/',
}

export interface EventListFilters {
  status: EventStatus | ''
  search: string
  page: number
}

export function useEventList(
  scope: Scope,
  query: {
    statuses: EventStatus[]
    search: string
    page: number
    ordering: 'start,listed' | '-listed'
  },
) {
  return usePagedList<EventItem>(
    [scope, 'events', query],
    EVENT_LIST_PATH[scope],
    {
      status: query.statuses,
      ordering: query.ordering,
      search: query.search.trim(),
      page: query.page,
    },
  )
}

// Relations are written as ids, though events read them back whole
export type EventPatch = Partial<
  Pick<
    EventItem,
    | 'title'
    | 'description'
    | 'start_datetime'
    | 'end_datetime'
    | 'max_tickets_per_buyer'
  > & { category: string; photo: File }
>

export const useUpdateEvent = (id: string) =>
  useEventAction((patch: EventPatch) =>
    apiFetch<EventItem>(`/events/${id}/`, { method: 'PATCH', body: patch }),
  )

// A lower price refunds buyers who paid more; an organizer's price change
// sends the event back for review (the backend decides both)
export function useUpdateTierPrice(eventId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ tierId, price }: { tierId: string; price: string }) =>
      apiFetch<TicketTier>(`/events/${eventId}/ticket-tiers/${tierId}/`, {
        method: 'PATCH',
        body: { price },
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['events', 'tiers', eventId] })
      void client.invalidateQueries({ queryKey: ['events', 'detail', eventId] })
      void client.invalidateQueries({ queryKey: ['seats', eventId] })
      void client.invalidateQueries({ queryKey: ['sales', eventId] })
      refreshEventLists(client)
    },
  })
}

// Every list that shows events, after an owner or an admin changes one
export function refreshEventLists(client: QueryClient) {
  void client.invalidateQueries({ queryKey: ['organizer'] })
  void client.invalidateQueries({ queryKey: ['admin'] })
  void client.invalidateQueries({ queryKey: ['events', 'list'] })
}

// A change to one event that answers with the event as it is now
function useEventAction<TVars>(request: (vars: TVars) => Promise<EventItem>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (event) => {
      const queryKey = ['events', 'detail', event.id]
      client.setQueryData(queryKey, event)
      // Only a GET carries the lowest price and whether it's sold out
      void client.invalidateQueries({ queryKey })
      refreshEventLists(client)
    },
  })
}

// Owner or admin. Cancelling refunds every booking, so callers confirm first.
export const useCancelEvent = () =>
  useEventAction((id: string) =>
    apiFetch<EventItem>(`/events/${id}/cancel/`, { method: 'POST' }),
  )

// Only what changes: running late moves the end, postponing moves both
export type NewDates = Partial<
  Pick<EventItem, 'start_datetime' | 'end_datetime'>
>

// Owner or admin: push the end time later (rain delay, overrun, resumed next
// day). No review; ticket holders are emailed if the day changes.
export const useRunningLate = (id: string) =>
  useEventAction((dates: NewDates) =>
    apiFetch<EventItem>(`/events/${id}/end-extensions/`, {
      method: 'POST',
      body: dates,
    }),
  )

// Owner or admin: move the whole event to a later date. Tickets stay valid;
// buyers are emailed and can ask for a refund until a day before.
export const usePostponeEvent = (id: string) =>
  useEventAction((dates: NewDates) =>
    apiFetch<EventItem>(`/events/${id}/postponements/`, {
      method: 'POST',
      body: dates,
    }),
  )

// ---------- door ----------

// Owner or admin. The server decides; refusals come back as 400, 404 or 409.
export function useCheckIn(eventId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (code: string) =>
      apiFetch<Ticket>(`/events/${eventId}/check-ins/`, {
        method: 'POST',
        body: { code },
      }),
    // Count the admission at once instead of reloading the whole report each
    // scan; other doors' scans arrive with the door's periodic refresh
    onSuccess: () => {
      client.setQueryData<EventSales>(
        ['sales', eventId],
        (sales) => sales && { ...sales, attended: sales.attended + 1 },
      )
      void client.invalidateQueries({ queryKey: ['sales', eventId, 'tickets'] })
    },
  })
}

// ---------- trash ----------

// The backend scopes it: an organizer's own deleted events, everyone's for an admin
export function useTrashedEvents(page: number) {
  return usePagedList<EventItem>(['organizer', 'trash', page], '/events/', {
    include_inactive: true,
    is_active: false,
    page,
  })
}

function useDeleteEvent(query?: { hard: true }) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/events/${id}/`, { method: 'DELETE', query }),
    onSuccess: (_, id) => {
      // Its public page is gone for everyone but its buyers
      client.removeQueries({ queryKey: ['events', 'detail', id] })
      refreshEventLists(client)
    },
  })
}

// Owner or admin; only cancelled or completed events (the backend says why not)
export const useMoveToTrash = () => useDeleteEvent()

// Refused (409) while bookings, tickets or payouts point at the event
export const useDeleteForever = () => useDeleteEvent({ hard: true })

export const useRestoreEvent = () =>
  useEventAction((id: string) =>
    apiFetch<EventItem>(`/events/${id}/restore/`, { method: 'POST' }),
  )

// ---------- sales ----------

export interface TicketTypeSales {
  name: string
  // Decimal strings in the report's `currency`
  price: string
  // Every ticket bought, and those not refunded or returned since
  sold: number
  kept: number
  capacity: number
  gross_revenue: string
}

export interface EventSales {
  currency: string
  capacity: number
  tickets_sold: number
  tickets_kept: number
  tickets_refunded: number
  attended: number
  gross_revenue: string
  refunded: string
  // The organizer's share: the payout's amount once it exists, else
  // what stays after refunds less Eventra's fee
  net_amount: string
  payout_status: PayoutState
  // Refunds that failed; "Retry refunds" sends them again
  failed_refunds: number
  tiers: TicketTypeSales[]
}

// `live` keeps the door's count fresh while other doors are scanning too
export function useEventSales(id: string | undefined, live = false) {
  return useQuery({
    queryKey: ['sales', id],
    queryFn: ({ signal }) =>
      apiFetch<EventSales>(`/events/${id}/sales/`, { signal }),
    enabled: isUuid(id),
    retry: false,
    refetchInterval: live ? DOOR_REFRESH_MS : false,
  })
}

// One ticket of the report. Names only: buyers' emails are never sent.
export interface TicketSale {
  id: string
  ticket_code: string
  buyer_name: string
  seat: string
  bought_at: string
  used_at: string | null
  status: 'valid' | 'used' | 'refunded'
  price: string
  refunded: string
}

export function useEventTickets(
  id: string | undefined,
  filters: { page: number; search: string },
) {
  return usePagedList<TicketSale>(
    ['sales', id, 'tickets', filters],
    `/events/${id}/sales/tickets/`,
    { page: filters.page, search: filters.search || undefined },
    { enabled: isUuid(id) },
  )
}

// ---------- payouts ----------

export type PayoutStatus = 'pending' | 'processing' | 'settled' | 'failed'

// Where a payout goes: the organizer's account, or a Partner's on admin events
export interface PaidTo {
  name: string
  provider: string
  // Always masked: "•••• 4821"
  account_number: string
}

export function describePaidTo(paidTo: PaidTo | null): string {
  return paidTo
    ? `${paidTo.name}, ${paidTo.provider} ${paidTo.account_number}`
    : 'the payee (no payout account yet)'
}

export interface Payout {
  id: string
  event_id: string
  event_title: string
  currency: string
  // Decimal strings in `currency`
  gross_revenue: string
  platform_fee: string
  net_amount: string
  paid_to: PaidTo | null
  status: PayoutStatus
  settled_at: string | null
  created_at: string
}

// Their names are PAYOUT_LABEL (features/dashboards/constants)
export const PAYOUT_TONE: Record<PayoutStatus, StatusTone> = {
  pending: 'neutral',
  processing: 'warning',
  settled: 'success',
  failed: 'danger',
}

// Organizers see their own payouts; admins see everyone's
export function usePayouts(scope: Scope, page: number) {
  return usePagedList<Payout>(
    [scope, 'payouts', 'paid', page],
    `/${scope}/payouts/`,
    { page },
  )
}

// Completed events that sold tickets and have no payout yet. Admins see all
// of them ("ready to pay out"); organizers see their own ("upcoming").
export interface AwaitingPayout {
  event_id: string
  event_title: string
  organizer_name: string
  venue_name: string
  // The venue's IANA zone
  time_zone: string
  completed_at: string
  payout_available_at: string
  // True once the 24-hour wait after completion is over
  eligible: boolean
  currency: string
  // Decimal strings in `currency`
  gross_revenue: string
  platform_fee: string
  net_amount: string
  paid_to: PaidTo | null
}

// `eligible`: the 24-hour wait is over, so it can be paid out ("Ready");
// otherwise it's still "Upcoming"
export function useAwaitingPayouts(
  scope: Scope,
  eligible: boolean,
  page: number,
) {
  return usePagedList<AwaitingPayout>(
    [scope, 'payouts', 'awaiting', eligible, page],
    scope === 'admin'
      ? '/admin/payouts/ready/'
      : '/organizer/payouts/upcoming/',
    { eligible, page },
  )
}

// ---------- venue requests ----------

export type VenueRequestStatus = 'pending' | 'fulfilled' | 'rejected'

export interface VenueRequest {
  id: string
  requested_by: string
  venue_name: string
  city: string
  country: string
  notes: string
  status: VenueRequestStatus
  admin_notes: string
  created_at: string
  reviewed_at: string | null
}

export const VENUE_REQUEST_STATUS: Record<
  VenueRequestStatus,
  { label: string; tone: StatusTone }
> = {
  pending: { label: 'Waiting for review', tone: 'warning' },
  fulfilled: { label: 'Venue added', tone: 'success' },
  rejected: { label: 'Declined', tone: 'danger' },
}

// The same endpoint serves both roles: an admin gets every request
// "asked" is oldest first (admins work through them), "-asked" newest first;
// `status: 'pending'` with `enabled` gives the admin's waiting count
export function useVenueRequests(
  query: { ordering: 'asked' | '-asked'; status?: 'pending'; page: number },
  enabled = true,
) {
  return usePagedList<VenueRequest>(
    ['venue-requests', query],
    '/venue-requests/',
    query,
    { enabled },
  )
}

export function useCreateVenueRequest() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (
      body: Pick<VenueRequest, 'venue_name' | 'city' | 'country' | 'notes'>,
    ) => apiFetch<VenueRequest>('/venue-requests/', { method: 'POST', body }),
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: ['venue-requests'] }),
  })
}
