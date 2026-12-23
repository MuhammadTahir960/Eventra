import {
  useMutation,
  useQueries,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { apiDownload, apiFetch } from '@/lib/api-client'
import { usePagedList } from '@/lib/pagination'
import type { EventItem } from '@/features/events/types'
import { DAY_MS } from '@/lib/constants'

export type TicketStatus = 'valid' | 'used' | 'cancelled'

// Shape of the backend's TicketSerializer
export interface Ticket {
  id: string
  booking: string
  event_id: string
  event_title: string
  section: string
  // '' at a table and for a standing place
  row_label: string
  seat_number: number
  // A standing place: its number is never shown
  standing: boolean
  // What the QR code encodes; staff scan it at the door
  ticket_code: string
  // Decimal string; "0.00" for a free ticket
  price: string
  attendee_name: string
  status: TicketStatus
  created_at: string
}

const TICKET_STATUS: Record<
  TicketStatus,
  // `closed` says why a ticket no longer gets anyone in; its code is not shown
  { label: string; tone: 'success' | 'neutral' | 'danger'; closed?: string }
> = {
  valid: { label: 'Valid', tone: 'success' },
  used: {
    label: 'Used',
    tone: 'neutral',
    closed: 'This ticket was already used for entry.',
  },
  cancelled: {
    label: 'Cancelled',
    tone: 'danger',
    closed: 'This ticket was cancelled and can’t be used for entry.',
  },
}

// An event is over once it has ended, even before the server marks it
// completed (the door closes then too)
export const hasEnded = (
  event: Pick<EventItem, 'status' | 'end_datetime'>,
  now = Date.now(),
) =>
  event.status === 'completed' || new Date(event.end_datetime).getTime() <= now

// What a ticket's status means to its holder: a valid ticket for an event that
// is over has expired, unused, and a used one is a memory
export function ticketStatus(
  ticket: Pick<Ticket, 'status'>,
  event?: Pick<EventItem, 'status' | 'end_datetime'>,
): (typeof TICKET_STATUS)[TicketStatus] {
  const ended = event && hasEnded(event)
  if (ended && ticket.status === 'valid')
    return {
      label: 'Expired',
      tone: 'neutral',
      closed: 'This event has ended.',
    }
  if (ended && ticket.status === 'used')
    return { ...TICKET_STATUS.used, closed: 'You were there.' }
  return TICKET_STATUS[ticket.status]
}

// One page of a My tickets tab: upcoming soonest first, past most recent
// first (the server splits and orders them)
export function useMyTickets(when: 'upcoming' | 'past', page: number) {
  return usePagedList<Ticket>(['tickets', 'mine', when, page], '/tickets/', {
    when,
    page,
  })
}

// The buyer cancels: a postponed event's buyer is refunded in full, and free
// tickets are simply handed back. The seats go back on sale either way.
export function useCancelBooking() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (bookingId: string) =>
      apiFetch(`/bookings/${bookingId}/cancel/`, { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['tickets'] })
    },
  })
}

// Outside the hook, so the map stays the same one until an event changes
function joinEvents(results: UseQueryResult<EventItem>[]) {
  const byId = new Map<string, EventItem>()
  for (const { data } of results) if (data) byId.set(data.id, data)
  return { byId, isPending: results.some((result) => result.isPending) }
}

// Tickets carry only the event's id and title; dates and venues come from
// the events themselves. Buyers can always open events they paid for, even
// cancelled or trashed ones; a failed lookup just leaves that event's details out.
export function useEventsById(ids: string[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ['events', 'detail', id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiFetch<EventItem>(`/events/${id}/`, { signal }),
      retry: false,
    })),
    combine: joinEvents,
  })
}

// Free tickets can be handed back until the event starts, also while it is
// in review or sent back (as the backend's cancel_booking allows)
export function canReturnFree(event: EventItem, now = Date.now()): boolean {
  return (
    event.status !== 'cancelled' &&
    now < new Date(event.start_datetime).getTime()
  )
}

// Offered until a day before the new start (REFUND_REQUEST_CUTOFF_HOURS in
// the backend's payments/services.py)
export function canRefundPostponed(
  event: EventItem,
  now = Date.now(),
): boolean {
  return (
    event.postponed_from !== null &&
    event.status !== 'cancelled' &&
    now < new Date(event.start_datetime).getTime() - DAY_MS
  )
}

export async function downloadTicketPdf(ticket: Ticket) {
  const blob = await apiDownload(`/tickets/${ticket.id}/pdf/`)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `ticket-${ticket.ticket_code}.pdf`
  link.click()
  // Give the browser a moment to start the download before freeing it
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
