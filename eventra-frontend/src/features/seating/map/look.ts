import type { SeatStatus } from '../types'
import type { SectionLook } from './VenueMap'

// One look for every event's seat map (the buyer's, the organizer's wizard and
// the event card for organizers and admins): a section is washed in its tier's
// colour as strongly as it has places left, its seats carry that colour, and
// the states are the brand book's
export const SEAT_STATE_COLORS = {
  mine: 'var(--flame)',
  held: 'var(--ink-tint)',
  sold: 'var(--hairline-strong)',
  unpriced: 'var(--muted-foreground)',
} as const

export function eventSectionLook({
  color,
  left,
  closed,
  outlined,
}: {
  // Its tier's colour; none: no price yet
  color: string | undefined
  // Share of its places still free, 0 to 1
  left: number
  closed: boolean
  outlined?: boolean
}): SectionLook {
  if (closed) return { fill: 'var(--sand-raised)', hatched: true }
  if (!color) return { fill: 'var(--card)', dashed: true }
  if (left === 0) return { fill: SEAT_STATE_COLORS.sold, left: 0 }
  return { fill: color, left, outlined }
}

// A seat's colour; null draws a hollow ring (closed, not for sale)
export function eventSeatColor(
  status: SeatStatus,
  color: string | undefined,
  mine = false,
): string | null {
  if (mine) return SEAT_STATE_COLORS.mine
  if (status === 'available') return color ?? SEAT_STATE_COLORS.unpriced
  if (status === 'held') return SEAT_STATE_COLORS.held
  if (status === 'booked') return SEAT_STATE_COLORS.sold
  return null
}

// A section as the organizer's maps name it
export const sectionLabel = (name: string, closed: boolean) =>
  closed ? `${name} · closed` : name
