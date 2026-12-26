import type { StatusTone } from '@/components/StatusBadge'
import type { EventItem, EventStatus } from './types'

export const EVENT_STATUS: Record<
  EventStatus,
  { label: string; tone: StatusTone }
> = {
  pending_approval: { label: 'Pending approval', tone: 'warning' },
  approved: { label: 'On sale', tone: 'success' },
  rejected: { label: 'Sent back', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
  completed: { label: 'Completed', tone: 'neutral' },
}

// Over one way or another (cancelled or completed): can't be edited, can be moved to the trash
export const TERMINAL: EventStatus[] = ['cancelled', 'completed']

// The signed-in user organizes this event (the server's owner-only rules)
export function ownsEvent(
  event: Pick<EventItem, 'organizer'>,
  user: { id: string } | null | undefined,
): boolean {
  return Boolean(user) && event.organizer === user?.id
}

export const hasStarted = (
  event: Pick<EventItem, 'start_datetime'>,
  now = Date.now(),
) => new Date(event.start_datetime).getTime() <= now

// An event is over once it has ended, even before the server marks it
// completed (the door closes then too)
export const hasEnded = (
  event: Pick<EventItem, 'status' | 'end_datetime'>,
  now = Date.now(),
) =>
  event.status === 'completed' || new Date(event.end_datetime).getTime() <= now

// 'sold_out' is the event page's alone: the seat map stays open, live, for seats
// that come back
export type BookingBlocker = 'not_on_sale' | 'started' | 'sold_out'

// Why seats can't be picked for this event, or null if they can.
// The backend enforces the same rules (hold returns 400/409), this just lets
// the page explain it up front instead of failing after a click.
export function bookingBlocker(event: EventItem): BookingBlocker | null {
  if (event.status !== 'approved') return 'not_on_sale'
  if (hasStarted(event)) return 'started'
  return null
}

export const BLOCKER_MESSAGE: Record<BookingBlocker, string> = {
  not_on_sale: 'Tickets are not on sale for this event.',
  started: 'This event has already started.',
  sold_out: 'Sold out.',
}

// The label of the button that cancels, or voids, an event
export function cancelLabel(
  event: Pick<EventItem, 'status'>,
  refunds: boolean,
) {
  if (event.status === 'completed') return 'Void and refund everyone…'
  return refunds ? 'Cancel and refund everyone…' : 'Cancel event…'
}
