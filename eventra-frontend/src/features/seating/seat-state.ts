import type { EventSeat, SeatMapData, SeatSocketMessage } from './types'

const STATUSES: readonly string[] = ['available', 'held', 'booked', 'closed']

function isSeat(value: unknown): value is EventSeat {
  if (typeof value !== 'object' || value === null) return false
  const seat = value as Record<string, unknown>
  return (
    typeof seat.id === 'string' &&
    typeof seat.section === 'string' &&
    typeof seat.row_label === 'string' &&
    typeof seat.seat_number === 'number' &&
    typeof seat.standing === 'boolean' &&
    typeof seat.status === 'string' &&
    STATUSES.includes(seat.status)
  )
}

// Socket data is untrusted: accept only well-formed messages we know about
export function parseSeatMessage(raw: string): SeatSocketMessage | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const message = data as Record<string, unknown>

  if (
    message.type === 'seat_update' &&
    Array.isArray(message.seats) &&
    message.seats.every(isSeat)
  ) {
    return { type: message.type, seats: message.seats }
  }
  return null
}

// An update changes only the seats it names. The seats come over REST, so
// without them an update waits for that load.
export function applySeatMessage(
  current: SeatMapData | undefined,
  message: SeatSocketMessage,
): SeatMapData | undefined {
  if (!current) return current
  const changes = new Map(message.seats.map((seat) => [seat.id, seat]))
  return {
    ...current,
    seats: current.seats.map((seat) => changes.get(seat.id) ?? seat),
  }
}

// Places in the buyer's cart that are no longer held for them: the hold ran
// out and was released, or the seat was sold or closed since
export function lostHolds(
  seats: EventSeat[],
  mine: ReadonlySet<string>,
): EventSeat[] {
  return seats.filter((seat) => mine.has(seat.id) && seat.status !== 'held')
}

// How a place reads on tickets and lists, as the backend's EventSeat.label:
// "Pit" for a standing spot, "T5, seat 2" at a table, else section, row, seat
export function seatLabel(seat: {
  section: string
  row_label: string
  seat_number: number
  standing: boolean
}): string {
  if (seat.standing) return seat.section
  if (!seat.row_label) return `${seat.section}, seat ${seat.seat_number}`
  return `${seat.section}, row ${seat.row_label}, seat ${seat.seat_number}`
}
