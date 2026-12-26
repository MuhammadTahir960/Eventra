import type { Category, League, Team, Venue } from '@/features/catalog/types'

export type EventType = 'general' | 'sports_match'

export type EventStatus =
  'pending_approval' | 'approved' | 'rejected' | 'cancelled' | 'completed'

// Shape of the backend's EventSerializer. Venue, category, league and teams
// come back whole (they are written as ids); organizer is an id.
// `rejection_reason` is only sent to the event's own organizer and to admins.
export interface EventItem {
  id: string
  organizer: string
  venue: Venue | null
  category: Category | null
  league: League | null
  home_team: Team | null
  away_team: Team | null
  title: string
  // Used only for the seat-map WebSocket URL; pages are addressed by `id`
  slug: string
  description: string
  // The organizer's own picture; null falls back to the teams or the venue
  photo: string | null
  // The same picture at 640 px, for lists and cards
  photo_small: string | null
  event_type: EventType
  status: EventStatus
  // Only for the event's organizer and admins
  rejection_reason?: string
  organizer_name?: string
  // Workspace lists only: tickets people hold (valid or used)
  tickets_held?: number | null
  // GET /events/ and /events/{id}/ only: the cheapest and dearest
  // ticket, decimal strings like "45.00"
  lowest_price?: string | null
  highest_price?: string | null
  sold_out?: boolean | null
  sent_back_at?: string | null
  door_opens_at?: string
  // The name of the venue seat map the event copied
  layout_name: string | null
  max_tickets_per_buyer: number
  // Instants (UTC). Shown, and written, as the wall-clock time in `time_zone`
  start_datetime: string
  end_datetime: string
  time_zone: string
  // ISO 4217, lower case ("pkr"); from the venue's country
  currency: string | null
  // Set when the event is marked completed; payouts open 24h later
  completed_at: string | null
  // The first start date, kept when the event is postponed; null otherwise
  postponed_from: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

// GET /events/locations/: a place that has events on the public lists
export interface EventLocation {
  country: string
  city: string
}

// GET /events/{id}/ticket-tiers/ returns a plain array (not paginated)
export interface TicketTier {
  id: string
  event: string
  name: string
  // Decimal string, e.g. "45.00"
  price: string
  created_at: string
}
