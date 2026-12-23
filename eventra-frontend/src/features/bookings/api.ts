import { MINUTE_MS } from '@/lib/constants'
import { ApiError, apiFetch, isNotFound } from '@/lib/api-client'
import type { Booking, EventSeat } from '@/features/seating/types'

// POST /bookings/{id}/checkout/: creates or refreshes the PaymentIntent, or
// confirms free tickets on the spot (status "confirmed", no client secret)
export interface CheckoutResponse {
  client_secret: string
  publishable_key: string
  status: string
}

export const bookingsApi = {
  get: (id: string, signal?: AbortSignal) =>
    apiFetch<Booking>(`/bookings/${id}/`, { signal }),

  checkout: (id: string) =>
    apiFetch<CheckoutResponse>(`/bookings/${id}/checkout/`, {
      method: 'POST',
    }),
}

// The hold or booking ran out on the server first. A closed event is a 409 too,
// so its message tells them apart.
export function hasExpired(error: unknown): boolean {
  return (
    isNotFound(error) ||
    (error instanceof ApiError &&
      error.status === 409 &&
      error.message.includes('expired'))
  )
}

// Pending bookings expire this long after they're created
// (BOOKING_EXPIRY_MINUTES in the backend's bookings/services.py)
export const BOOKING_EXPIRY_MS = 5 * MINUTE_MS

export function bookingDeadline(booking: Pick<Booking, 'created_at'>): Date {
  return new Date(new Date(booking.created_at).getTime() + BOOKING_EXPIRY_MS)
}

// The booking API returns no event or seat details, so the seat page hands
// them to checkout. Kept in sessionStorage too, so a reload keeps the summary.
export interface CheckoutContext {
  eventId: string
  eventTitle: string
  seats: EventSeat[]
}

const CONTEXT_PREFIX = 'eventra-checkout-'
const contextKey = (bookingId: string) => `${CONTEXT_PREFIX}${bookingId}`

// On sign-out: the summaries name the previous user's event and seats
export function clearCheckoutContexts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(CONTEXT_PREFIX)) sessionStorage.removeItem(key)
    }
  } catch {
    // Storage blocked: nothing was saved either
  }
}

export function saveCheckoutContext(
  bookingId: string,
  context: CheckoutContext,
) {
  // Only the latest checkout's summary is kept: older ones would pile up
  clearCheckoutContexts()
  try {
    sessionStorage.setItem(contextKey(bookingId), JSON.stringify(context))
  } catch {
    // Storage blocked: the summary just won't survive a reload
  }
}

export function loadCheckoutContext(bookingId: string): CheckoutContext | null {
  try {
    const raw = sessionStorage.getItem(contextKey(bookingId))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    // Our own data, but storage is editable: check the shape before use
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as CheckoutContext).eventId === 'string' &&
      typeof (parsed as CheckoutContext).eventTitle === 'string' &&
      Array.isArray((parsed as CheckoutContext).seats)
    ) {
      return parsed as CheckoutContext
    }
  } catch {
    // Unreadable or blocked storage
  }
  return null
}
