import { apiFetch } from '@/lib/api-client'
import type { Layout } from './map/core'
import type {
  Booking,
  EventSeat,
  HoldResponse,
  SeatMapData,
  VenueLayoutDetail,
  VenueLayoutSummary,
} from './types'

const layoutsUrl = (venueId: string, layoutId?: string) =>
  `/venues/${venueId}/layouts/${layoutId ? `${layoutId}/` : ''}`

export const seatingApi = {
  // Public: the event's seat map with each seat's current status
  getSeats: (eventId: string, signal?: AbortSignal) =>
    apiFetch<SeatMapData>(`/events/${eventId}/seats/`, { signal }),

  // The event's owner takes an unsold seat off sale, or puts it back
  setSeatClosed: (eventId: string, seatId: string, closed: boolean) =>
    apiFetch<EventSeat>(`/events/${eventId}/seats/${seatId}/`, {
      method: 'PATCH',
      body: { status: closed ? 'closed' : 'available' },
    }),

  // A venue's seat maps: organizers and admins read, admins write
  listLayouts: (venueId: string, signal?: AbortSignal) =>
    apiFetch<VenueLayoutSummary[]>(layoutsUrl(venueId), { signal }),
  getLayout: (venueId: string, layoutId: string, signal?: AbortSignal) =>
    apiFetch<VenueLayoutDetail>(layoutsUrl(venueId, layoutId), { signal }),
  createLayout: (venueId: string, name: string, layout: Layout) =>
    apiFetch<VenueLayoutDetail>(layoutsUrl(venueId), {
      method: 'POST',
      body: { name, layout },
    }),
  // `version` is the updated_at the editor opened (the layout's ETag): 412
  // if someone saved since
  saveLayout: (
    venueId: string,
    layoutId: string,
    changes: { name?: string; layout?: Layout },
    version: string,
  ) =>
    apiFetch<VenueLayoutDetail>(layoutsUrl(venueId, layoutId), {
      method: 'PATCH',
      body: changes,
      headers: { 'If-Match': `"${version}"` },
    }),
  deleteLayout: (venueId: string, layoutId: string) =>
    apiFetch<void>(layoutsUrl(venueId, layoutId), { method: 'DELETE' }),

  // Holds places as they're picked: numbered seats by id, or a number of
  // standing places the server picks. Every hold on the event joins one group
  // that ends 5 minutes after the first. 409 means some were taken (`seat_ids`
  // names them) or too few standing places are left.
  holdSeats: (
    eventId: string,
    places: { seat_ids: string[] } | { section: string; quantity: number },
  ) =>
    apiFetch<HoldResponse>(`/events/${eventId}/seat-holds/`, {
      method: 'POST',
      body: places,
    }),

  // Lets go of one held seat or standing place
  releaseSeat: (eventId: string, seatId: string) =>
    apiFetch<void>(`/events/${eventId}/seat-holds/${seatId}/`, {
      method: 'DELETE',
    }),

  // Turns the held group into a pending booking. Safe to repeat with the same
  // hold id: the backend returns the existing booking instead of another.
  createBooking: (holdId: string) =>
    apiFetch<Booking>('/bookings/', {
      method: 'POST',
      body: { hold_id: holdId },
    }),

  // Lets go of the signed-in user's holds on this event, including an unpaid
  // booking's, so seats picked before leaving checkout (back button or
  // "Change seats") are released. A paid booking is never touched.
  releaseMyHolds: (eventId: string) =>
    apiFetch<void>(`/events/${eventId}/seat-holds/`, { method: 'DELETE' }),

  // Single-use, 30 second ticket for opening the seat WebSocket
  getSocketTicket: () =>
    apiFetch<{ ticket: string; expires_at: string }>('/auth/ws-tickets/', {
      method: 'POST',
    }),
}
