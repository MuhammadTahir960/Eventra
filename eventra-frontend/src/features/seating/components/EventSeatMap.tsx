import { plural } from '@/lib/format'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { eventMapPlaceholder } from '../map/placeholder'
import { LazyVenueMap } from '../map/LazyVenueMap'
import { useEventMap } from '../event-map'
import { SeatMapKey } from './SeatMapKey'
import type { SeatPlace, Section } from '../map/core'
import { eventSeatColor, eventSectionLook } from '../map/look'
import type { SectionLook } from '../map/VenueMap'

const MIN_MAP_PX = 200
const MAX_MAP_PX = 420
// The space the sticky card keeps above and below itself in the window
const CARD_GAP_PX = 24

// The card sticks beside a list, so the map takes the height the rest of the
// card leaves in the window, however many tiers and notes it holds: the whole
// card fits on a short laptop screen, and the map grows on a tall one
function FittedBox({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(MIN_MAP_PX)
  useEffect(() => {
    const box = ref.current
    const card = box?.closest('aside')
    if (!box || !card) return
    const fit = () => {
      const room =
        window.innerHeight -
        2 * CARD_GAP_PX -
        (card.offsetHeight - box.offsetHeight)
      setHeight(Math.min(MAX_MAP_PX, Math.max(MIN_MAP_PX, room)))
    }
    // Fires once on observing, then whenever the card's content changes
    const resized = new ResizeObserver(fit)
    resized.observe(card)
    window.addEventListener('resize', fit)
    return () => {
      resized.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [])
  return (
    <div ref={ref} style={{ height }}>
      {children}
    </div>
  )
}

// An event's seat map as the organizer set it up, for the event card: every
// seat in an open section in its tier's colour, closed sections hatched and
// closed seats as rings. Static: no live holds or sales, and no clicks.
export function EventSeatMap({
  eventId,
  currency,
}: {
  eventId: string
  currency: string | null | undefined
}) {
  const { seats, data, tiers, closedSeats, closedSections, colorOf } =
    useEventMap(eventId)

  // Every place in an open section shows as free
  const look = useMemo(
    () =>
      (el: Section): SectionLook =>
        eventSectionLook({
          color: colorOf(el.name),
          left: 1,
          closed: closedSections.has(el.name),
        }),
    [colorOf, closedSections],
  )
  const seatColor = useMemo(
    () => (place: SeatPlace) =>
      eventSeatColor(
        closedSeats.has(place.key) || closedSections.has(place.section)
          ? 'closed'
          : 'available',
        colorOf(place.section),
      ),
    [colorOf, closedSeats, closedSections],
  )

  const placeholder = eventMapPlaceholder(seats, data, 'h-[200px]')
  if (placeholder || !data) return placeholder

  return (
    <div className="flex flex-col gap-4">
      <FittedBox>
        <LazyVenueMap
          layout={data.layout}
          label={`Seat map: ${data.layout.name}`}
          look={look}
          seatColor={seatColor}
          describe={(el) =>
            closedSections.has(el.name) ? `${el.name} · closed` : el.name
          }
          fitKey={eventId}
          className="h-full"
        />
      </FittedBox>
      {/* A key, not a table: two or three tiers a line keeps the card in the window */}
      <SeatMapKey tiers={tiers} currency={currency} places />
      <p className="m-0 text-sm text-muted-foreground">
        {data.layout.name} seat map.{' '}
        {closedSections.size === 0 && closedSeats.size === 0
          ? 'Nothing is closed.'
          : `Closed for this event: ${[...closedSections].join(', ')}${closedSections.size && closedSeats.size ? ' and ' : ''}${closedSeats.size ? plural(closedSeats.size, 'single seat') : ''}.`}
      </p>
    </div>
  )
}
