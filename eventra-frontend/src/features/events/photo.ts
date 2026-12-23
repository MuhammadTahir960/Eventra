import type { EventItem } from './types'

// The photo an event shows: its own, else the venue's. A match without its own
// shows its teams instead, so it has none.
export function eventPhoto(event: EventItem): string | null {
  const isMatch =
    event.event_type === 'sports_match' && event.home_team && event.away_team
  return event.photo || (isMatch ? null : event.venue?.photo) || null
}
