import type { Layout } from './map/core'

// `closed`: the organizer took the seat off sale for this event
export type SeatStatus = 'available' | 'held' | 'booked' | 'closed'

// Shape of the backend's EventSeatSerializer (REST and WebSocket alike)
export interface EventSeat {
  id: string
  section: string
  // '' for a table's chairs and standing spots
  row_label: string
  seat_number: number
  // A spot in a standing area: sold by quantity, its number never shown
  standing: boolean
  ticket_tier: string
  tier_name: string
  price: string
  status: SeatStatus
}

// GET /events/{id}/seats/: the event's own copy of its layout, the sections
// the organizer closed (they have no seats) and every seat's state
export interface SeatMapData {
  layout: Layout & { name: string }
  closed_sections: string[]
  seats: EventSeat[]
}

// GET /venues/{id}/layouts/
export interface VenueLayoutSummary {
  id: string
  venue: string
  name: string
  seat_total: number
  created_at: string
  updated_at: string
}

// GET /venues/{id}/layouts/{layout_id}/
export interface VenueLayoutDetail extends VenueLayoutSummary {
  layout: Layout
}

// POST /events/{id}/seat-holds/
export interface HoldResponse {
  // Shared id of the held group; this is what POST /bookings/ takes
  hold_id: string
  // Seconds the hold has left
  expires_in: number
  seats: EventSeat[]
}

// POST /bookings/. The booking carries no event or seat details, so the
// caller keeps those itself (they are passed along to checkout).
export interface Booking {
  id: string
  status: 'pending' | 'confirmed' | 'cancelled' | 'refunded'
  total_amount: string
  currency: string | null
  source_hold_group_id: string
  // Seconds left to pay, below zero once it's over; null when not pending
  expires_in: number | null
  created_at: string
  updated_at: string
}

// Messages sent over /ws/seats/{slug}/ (read-only for the client)
export type SeatSocketMessage = { type: 'seat_update'; seats: EventSeat[] }

// Limits enforced by the backend (apps/seating/constants.py)
export const MAX_SEATS_PER_HOLD = 10
