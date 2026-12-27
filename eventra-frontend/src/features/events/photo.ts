import type { EventItem } from './types'

// The photo an event shows: its own, else the venue's. A match without its own
// shows its teams instead, so it has none. `small` is the copy for lists, if
// there is one (photos from before copies were made have none).
export function eventPhoto(event: EventItem, small = false): string | null {
  const isMatch =
    event.event_type === 'sports_match' && event.home_team && event.away_team
  const from = event.photo ? event : isMatch ? null : event.venue
  return (small && from?.photo_small) || from?.photo || null
}
