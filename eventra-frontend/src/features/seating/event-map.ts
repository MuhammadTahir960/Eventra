import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { tierColor, tierRanks } from '@/lib/tier-colors'
import { seatingApi } from './api'
import { seatKey } from './map/core'
import type { EventSeat, SeatMapData } from './types'

interface MapTier {
  id: string
  name: string
  price: string
  // Seats on sale in it: closed ones aren't counted
  places: number
}

interface MapSection {
  tierId: string
  tier: string
  price: string
  // Places still free, of those on sale (closed ones aren't counted)
  left: number
  total: number
  standing: boolean
}

export const keyOf = (seat: EventSeat) =>
  seatKey(seat.section, seat.row_label, seat.seat_number)

// What an event's seat map shows, read once from its seats: every map of an
// event (the buyer's, the event card, the edit page's Seats tab) reads it here
export function readSeatMap(data: SeatMapData | undefined) {
  const sections = new Map<string, MapSection>()
  const byTier = new Map<string, MapTier>()
  const byKey = new Map<string, EventSeat>()
  const closedSeats = new Set<string>()
  for (const seat of data?.seats ?? []) {
    const key = keyOf(seat)
    byKey.set(key, seat)
    const section = sections.get(seat.section) ?? {
      tierId: seat.ticket_tier,
      tier: seat.tier_name,
      price: seat.price,
      left: 0,
      total: 0,
      standing: seat.standing,
    }
    sections.set(seat.section, section)
    if (seat.status === 'closed') {
      closedSeats.add(key)
      continue
    }
    section.total += 1
    if (seat.status === 'available') section.left += 1
    const tier = byTier.get(seat.ticket_tier) ?? {
      id: seat.ticket_tier,
      name: seat.tier_name,
      price: seat.price,
      places: 0,
    }
    tier.places += 1
    byTier.set(seat.ticket_tier, tier)
  }
  const ranks = tierRanks([...byTier.values()], (tier) => tier.id)
  const tiers = [...byTier.values()].sort(
    (a, b) => ranks.get(a.id)! - ranks.get(b.id)!,
  )
  // A tier's colour, dearest first; none for a tier with nothing on sale
  const colorOfTier = (tierId: string) => {
    const rank = ranks.get(tierId)
    return rank === undefined ? undefined : tierColor(rank)
  }
  return {
    tiers,
    sections,
    byKey,
    closedSeats,
    closedSections: new Set(data?.closed_sections ?? []),
    colorOfTier,
    colorOf: (section: string) =>
      colorOfTier(sections.get(section)?.tierId ?? ''),
  }
}

// The seats for the event card and the edit page's Seats tab (the buyer's page
// has them live from its socket). `followsSales` (the Seats tab, which shows
// held and sold seats) re-fetches as usual; the static card never does, since
// a price change or a closed seat updates this cache itself
export function useEventMap(eventId: string, followsSales = false) {
  const seats = useQuery({
    queryKey: ['seats', eventId],
    queryFn: ({ signal }) => seatingApi.getSeats(eventId, signal),
    ...(!followsSales && { staleTime: Infinity }),
  })
  const data = seats.data
  const map = useMemo(() => readSeatMap(data), [data])
  return { seats, data, ...map }
}
