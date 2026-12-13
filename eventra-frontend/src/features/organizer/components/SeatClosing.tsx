import { useQueryClient } from '@tanstack/react-query'
import { LazyVenueMap, MapNotice } from '@/features/seating/map/LazyVenueMap'
import { eventMapPlaceholder } from '@/features/seating/map/placeholder'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { seatingApi } from '@/features/seating/api'
import { SeatMapKey } from '@/features/seating/components/SeatMapKey'
import { useEventMap } from '@/features/seating/event-map'
import type { SeatPlace, Section } from '@/features/seating/map/core'
import { eventSeatColor, eventSectionLook } from '@/features/seating/map/look'
import type { SectionLook } from '@/features/seating/map/VenueMap'
import { seatLabel } from '@/features/seating/seat-state'
import type { SeatMapData } from '@/features/seating/types'
import { errorMessage } from '@/lib/api-client'

// The edit page's Seats tab: the event's live seat map, and a closing mode in
// which a click takes an unsold seat off sale or puts it back. Each click
// saves at once, apart from the details form; held and sold seats can't change.
export function SeatClosing({
  eventId,
  currency,
}: {
  eventId: string
  currency: string | null | undefined
}) {
  const client = useQueryClient()
  const {
    seats,
    data,
    tiers,
    sections,
    byKey,
    closedSeats,
    closedSections,
    colorOf,
  } = useEventMap(eventId, true)
  const [closing, setClosing] = useState(false)
  // Seats changed in this visit, ringed so the organizer sees what they did
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{
    tone: 'success' | 'error'
    text: string
  } | null>(null)

  const totals = useMemo(() => {
    const all = [...sections.values()]
    const onSale = all.reduce((sum, section) => sum + section.left, 0)
    const placed = all.reduce((sum, section) => sum + section.total, 0)
    return { onSale, taken: placed - onSale, closed: closedSeats.size }
  }, [sections, closedSeats])

  const look = useMemo(
    () =>
      (el: Section): SectionLook => {
        const section = sections.get(el.name)
        return eventSectionLook({
          color: colorOf(el.name),
          left: section?.total ? section.left / section.total : 0,
          closed: closedSections.has(el.name),
        })
      },
    [sections, colorOf, closedSections],
  )
  const seatColor = useMemo(
    () => (place: SeatPlace) => {
      const seat = byKey.get(place.key)
      return seat ? eventSeatColor(seat.status, colorOf(seat.section)) : null
    },
    [byKey, colorOf],
  )

  async function toggle(place: SeatPlace) {
    const seat = byKey.get(place.key)
    if (!seat || busy) return
    if (seat.status === 'held' || seat.status === 'booked') {
      setMessage({
        tone: 'error',
        text: `${seatLabel(seat)} is ${seat.status === 'booked' ? 'sold' : 'held by a buyer'}, so it can’t be closed.`,
      })
      return
    }
    const close = seat.status === 'available'
    setBusy(true)
    try {
      const saved = await seatingApi.setSeatClosed(eventId, seat.id, close)
      // One seat changed: update it in place rather than load every seat again
      client.setQueryData<SeatMapData>(
        ['seats', eventId],
        (old) =>
          old && {
            ...old,
            seats: old.seats.map((s) => (s.id === saved.id ? saved : s)),
          },
      )
      void client.invalidateQueries({ queryKey: ['sales', eventId] })
      setChanged((current) => new Set(current).add(place.key))
      setMessage({
        tone: 'success',
        text: `${seatLabel(saved)} ${close ? 'closed' : 'back on sale'}.`,
      })
    } catch (caught) {
      setMessage({
        tone: 'error',
        text: errorMessage(caught, 'The seat could not be changed.'),
      })
    } finally {
      setBusy(false)
    }
  }

  const placeholder = eventMapPlaceholder(seats, data, 'aspect-[16/10]')
  if (placeholder || !data) return placeholder

  return (
    <div className="flex flex-col gap-4">
      {/* One box in both states, so the map below never moves */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4',
          closing && 'bg-warning-bg text-warning',
        )}
      >
        {closing ? (
          <p className="m-0 min-w-0 flex-1 text-sm">
            <strong className="font-semibold">Closing seats.</strong> Click an
            unsold seat to take it off sale, and again to put it back. Each
            click saves at once. Held and sold seats stay as they are.
          </p>
        ) : (
          <p className="m-0 min-w-0 max-w-xl flex-1 text-sm text-muted-foreground">
            Close an unsold seat to take it off sale, for example a broken seat
            or one kept for a camera. It takes effect at once and doesn’t send
            the event back for review.
          </p>
        )}
        <Button
          type="button"
          variant="primary"
          onClick={() => {
            setClosing(!closing)
            setMessage(null)
          }}
        >
          {closing ? 'Done' : 'Close seats'}
        </Button>
      </div>
      <div className="relative">
        <LazyVenueMap
          layout={data.layout}
          label={`Seat map: ${data.layout.name}`}
          look={look}
          seatColor={seatColor}
          ringed={changed}
          pickSeats={closing}
          onSeat={closing ? (place) => void toggle(place) : undefined}
          describe={(el) =>
            closedSections.has(el.name) ? `${el.name} · closed` : el.name
          }
          fitKey={eventId}
          className="aspect-[16/10] max-h-[65vh] min-h-[360px] w-full"
        />
        {message && <MapNotice tone={message.tone}>{message.text}</MapNotice>}
      </div>
      <SeatMapKey tiers={tiers} currency={currency} states="live" />
      <dl className="m-0 flex flex-wrap gap-x-8 gap-y-2">
        {(
          [
            ['On sale', totals.onSale],
            ['Held or sold', totals.taken],
            ['Closed', totals.closed],
          ] as const
        ).map(([term, value]) => (
          <div key={term} className="flex flex-col-reverse">
            <dt className="text-sm text-muted-foreground">{term}</dt>
            <dd className="m-0 font-display text-2xl tabular">
              {value.toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
