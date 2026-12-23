import type { EventItem, EventStatus } from '@/features/events/types'
import { DAY_MS } from '@/lib/constants'

const STILL_ON: EventStatus[] = ['approved', 'pending_approval']

// "Running late" is offered from a day before the start until the event
// completes: delayed starts, overruns and matches resumed the next day
export function canRunLate(event: EventItem, now = Date.now()): boolean {
  return (
    STILL_ON.includes(event.status) &&
    now >= new Date(event.start_datetime).getTime() - DAY_MS
  )
}

// Postponing is offered until the event starts
export function canPostpone(event: EventItem, now = Date.now()): boolean {
  return (
    STILL_ON.includes(event.status) &&
    now < new Date(event.start_datetime).getTime()
  )
}
