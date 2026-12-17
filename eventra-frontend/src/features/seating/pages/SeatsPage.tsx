import { HugeiconsIcon } from '@hugeicons/react'
import { LazyVenueMap } from '../map/LazyVenueMap'
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
} from '@hugeicons/core-free-icons'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Notice } from '@/components/Notice'
import { SwapLabel } from '@/components/SwapLabel'
import { Button } from '@/components/ui/button'
import { useEvent } from '@/features/events/hooks'
import { BLOCKER_MESSAGE, bookingBlocker } from '@/features/events/status'
import { ApiError, errorMessage } from '@/lib/api-client'
import { formatDateTime, formatMoney, plural } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import { sumPrices } from '@/lib/money'
import { cn } from '@/lib/utils'
import { seatingApi } from '../api'
import { SeatList } from '../components/SeatList'
import { SeatMapKey } from '../components/SeatMapKey'
import { readSeatMap } from '../event-map'
import { useLiveSeats, type ConnectionState } from '../hooks'
import {
  compareNatural,
  seatKey,
  type SeatPlace,
  type Section,
} from '../map/core'
import { eventSeatColor, eventSectionLook } from '../map/look'
import type { SectionLook } from '../map/VenueMap'
import { lostHolds, seatLabel } from '../seat-state'
import { MAX_SEATS_PER_HOLD, type EventSeat } from '../types'
import { usePageTitle } from '@/lib/use-page-title'
import { EventNotFound } from '@/features/events/components/EventNotFound'
import { saveCheckoutContext } from '@/features/bookings/api'
import { HeldUntil } from '@/features/bookings/components/HeldUntil'
import { useHasPassed } from '@/features/bookings/hooks'

// Leaflet only loads on this page

const CONNECTION_TEXT: Record<ConnectionState, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  polling: 'Updates every 15 seconds',
}

function ConnectionChip({ state }: { state: ConnectionState }) {
  const live = state === 'live'
  return (
    <span
      role="status"
      className={cn(
        'inline-flex h-7 w-fit items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold',
        live ? 'bg-success-bg text-success' : 'bg-muted text-muted-foreground',
      )}
    >
      {live && (
        <HugeiconsIcon icon={CheckmarkCircle02Icon} size={14} aria-hidden />
      )}
      {CONNECTION_TEXT[state]}
    </span>
  )
}

function bySeatOrder(a: EventSeat, b: EventSeat) {
  return (
    compareNatural(a.section, b.section) ||
    compareNatural(a.row_label, b.row_label) ||
    a.seat_number - b.seat_number
  )
}

const keyOf = (seat: EventSeat) =>
  seatKey(seat.section, seat.row_label, seat.seat_number)

export function SeatsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const event = useEvent(id)
  usePageTitle(
    event.data ? `Choose seats: ${event.data.title}` : 'Choose seats',
  )
  // Nothing to load when nothing can be booked: the page shows only the reason,
  // and the seat endpoints 404 for events that aren't public
  const liveSlug =
    event.data && !bookingBlocker(event.data) ? event.data.slug : undefined
  const { seats, connection, update } = useLiveSeats(
    liveSlug ? id : undefined,
    liveSlug,
  )

  // Places held for this buyer (numbered seats and standing spots) and the
  // group they share: every pick joins it and ends with it
  const [held, setHeld] = useState<{
    holdId: string | null
    expiresAt: Date | null
    ids: ReadonlySet<string>
  }>({ holdId: null, expiresAt: null, ids: new Set() })
  // Seats and standing areas with a hold or release on its way
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  // Picking waits for the release below, which would otherwise undo it. Kept
  // with its event, so another event's page waits for its own release.
  const [releasedFor, setReleasedFor] = useState<string | undefined>()
  const released = releasedFor === id
  const [picking, setPicking] = useState<string | null>(null)
  const [listView, setListView] = useState(false)
  const [message, setMessage] = useState<{
    tone: 'error' | 'warning'
    text: string
  } | null>(null)
  const [pending, setPending] = useState(false)

  const data = seats.data
  const allSeats = useMemo(() => data?.seats ?? [], [data])
  const {
    sections,
    tiers,
    byKey,
    closedSections: closed,
    colorOfTier: colorOf,
  } = useMemo(() => readSeatMap(data), [data])

  // Free the places held before coming back from checkout. No reload: the
  // socket carries the release, or the seat load after it opens already has it.
  useEffect(() => {
    if (!liveSlug || !isUuid(id)) return
    // Fail closed: picking now could join holds left from before into the
    // same booking without them showing here
    seatingApi.releaseMyHolds(id).then(
      () => setReleasedFor(id),
      () =>
        setMessage({
          tone: 'error',
          text: 'Seats can’t be picked right now. Reload the page to try again.',
        }),
    )
  }, [id, liveSlug])

  const selected = held.ids
  const mine = useMemo(
    () => allSeats.filter((seat) => selected.has(seat.id)),
    [allSeats, selected],
  )

  const cart = useMemo(
    () => mine.filter((seat) => !seat.standing).sort(bySeatOrder),
    [mine],
  )
  const heldIn = (section: string) =>
    mine.filter((seat) => seat.standing && seat.section === section)
  const standingLines = [
    ...new Set(mine.filter((s) => s.standing).map((s) => s.section)),
  ].map((name) => [name, heldIn(name)] as const)
  const count = mine.length
  const total = sumPrices(mine.map((seat) => seat.price))
  const free = count > 0 && Number(total) === 0
  // The server also counts tickets this buyer already has for the event
  const eventLimit = event.data?.max_tickets_per_buyer ?? MAX_SEATS_PER_HOLD
  const cap = Math.min(MAX_SEATS_PER_HOLD, eventLimit)
  const currency = event.data?.currency

  const capMessage = useCallback(
    () =>
      setMessage({
        tone: 'warning',
        text:
          cap < MAX_SEATS_PER_HOLD
            ? `This event allows ${plural(cap, 'ticket')} per person.`
            : `You can book up to ${cap} tickets at a time.`,
      }),
    [cap],
  )

  const mark = (keys: string[], on: boolean) =>
    setBusy((current) => {
      const next = new Set(current)
      for (const key of keys) {
        if (on) next.add(key)
        else next.delete(key)
      }
      return next
    })

  async function hold(
    key: string,
    places: Parameters<typeof seatingApi.holdSeats>[1],
    label: string,
  ) {
    if (!id) return
    mark([key], true)
    setMessage(null)
    try {
      const response = await seatingApi.holdSeats(id, places)
      // Shown at once, before the socket's broadcast
      update(response.seats)
      setHeld((current) => ({
        holdId: response.hold_id,
        expiresAt: new Date(response.expires_at),
        // A new group means the last one ran out: its places are gone
        ids: new Set([
          ...(current.holdId === response.hold_id ? current.ids : []),
          ...response.seats.map((seat) => seat.id),
        ]),
      }))
    } catch (caught) {
      const taken =
        caught instanceof ApiError &&
        caught.status === 409 &&
        Array.isArray((caught.data as { seat_ids?: unknown })?.seat_ids)
      // The map was out of date: load it again so it shows what was taken
      if (taken) void seats.refetch()
      setMessage(
        taken
          ? { tone: 'warning', text: `${label} was just taken. Pick another.` }
          : {
              tone: 'error',
              text: errorMessage(caught, `${label} could not be held.`),
            },
      )
    } finally {
      mark([key], false)
    }
  }

  // Takes places out of the cart and has the server let them go; returns the
  // ids it couldn't
  async function letGo(places: EventSeat[]) {
    if (!id) return []
    const ids = places.map((seat) => seat.id)
    mark(ids, true)
    setHeld((current) => ({
      ...current,
      ids: new Set([...current.ids].filter((seatId) => !ids.includes(seatId))),
    }))
    const results = await Promise.allSettled(
      ids.map((seatId) => seatingApi.releaseSeat(id, seatId)),
    )
    // The socket says what became of them; without it, ask
    if (connection !== 'live') void seats.refetch()
    mark(ids, false)
    return ids.filter((_, i) => results[i].status === 'rejected')
  }

  async function release(places: EventSeat[]) {
    const { holdId } = held
    const kept = await letGo(places)
    if (kept.length === 0) return
    // Still held, so checkout would book them: back in the cart
    setHeld((current) =>
      current.holdId === holdId
        ? { ...current, ids: new Set([...current.ids, ...kept]) }
        : current,
    )
    setMessage({
      tone: 'error',
      text: 'Some places could not be let go. Try again.',
    })
  }

  // Lost places leave the cart for good: `held` doesn't say by whom, so one
  // another buyer takes next would read as mine again. The server lets go too,
  // or a hold it still has (clocks differ) would be booked without showing here.
  const timeUp = useHasPassed(held.expiresAt)
  const lost = useMemo(
    () => (timeUp ? mine : lostHolds(mine, held.ids)),
    [timeUp, mine, held.ids],
  )
  const lose = useEffectEvent(() => {
    setMessage({
      tone: 'warning',
      text: `${[...new Set(lost.map(seatLabel))].join('; ')} ${lost.length === 1 ? 'is' : 'are'} no longer held for you.`,
    })
    void letGo(lost)
  })
  useEffect(() => {
    if (lost.length === 0) return
    const timer = setTimeout(() => lose())
    return () => clearTimeout(timer)
  }, [lost])

  function toggle(seat: EventSeat) {
    if (!released || busy.has(seat.id)) return
    if (selected.has(seat.id)) return void release([seat])
    if (count >= cap) return capMessage()
    void hold(seat.id, { seat_ids: [seat.id] }, seatLabel(seat))
  }

  function setQuantity(section: string, quantity: number) {
    if (!released || busy.has(section)) return
    const places = heldIn(section)
    if (quantity < places.length) return void release(places.slice(quantity))
    if (quantity === places.length) return
    if (count >= cap) return capMessage()
    void hold(section, { section, quantity: quantity - places.length }, section)
  }

  // ---- the map's look, from the live seats ----
  const look = useCallback(
    (el: Section): SectionLook => {
      const info = sections.get(el.name)
      return eventSectionLook({
        color: info && colorOf(info.tierId),
        left: info?.total ? info.left / info.total : 0,
        closed: closed.has(el.name) || !info,
        outlined: picking === el.name,
      })
    },
    [sections, closed, colorOf, picking],
  )
  const seatColor = useCallback(
    (place: SeatPlace) => {
      const seat = byKey.get(place.key)
      if (!seat) return null
      return eventSeatColor(
        seat.status,
        colorOf(seat.ticket_tier),
        selected.has(seat.id),
      )
    },
    [byKey, selected, colorOf],
  )
  const ringed = useMemo(() => new Set(cart.map(keyOf)), [cart])
  const describe = useCallback(
    (el: Section) => {
      const info = sections.get(el.name)
      if (closed.has(el.name) || !info)
        return `${el.name} · not on sale for this event`
      return `${el.name} · ${info.tier} · ${formatMoney(info.price, currency)} · ${info.left.toLocaleString()} left`
    },
    [sections, closed, currency],
  )
  // The map reads its handlers fresh on each click, so these needn't be stable
  function onSeat(place: SeatPlace) {
    const seat = byKey.get(place.key)
    if (!seat || seat.status === 'closed')
      return setMessage({ tone: 'warning', text: 'That seat isn’t for sale.' })
    if (seat.status !== 'available' && !selected.has(seat.id))
      return setMessage({
        tone: 'warning',
        text: `${seatLabel(seat)} is taken. Pick another seat.`,
      })
    toggle(seat)
  }
  function onSection(el: Section) {
    if (el.kind !== 'standing') return
    if (closed.has(el.name))
      return setMessage({
        tone: 'warning',
        text: `${el.name} isn’t on sale for this event.`,
      })
    setPicking(el.name)
  }

  async function checkout() {
    if (!event.data || !held.holdId || count === 0) return
    setPending(true)
    setMessage(null)
    try {
      // Everything picked is already held, as one group
      const booking = await seatingApi.createBooking(held.holdId)
      const context = {
        eventId: event.data.id,
        eventTitle: event.data.title,
        seats: mine,
      }
      saveCheckoutContext(booking.id, context)
      navigate(`/checkout/${booking.id}`, { state: context })
    } catch (caught) {
      setMessage({
        tone: 'error',
        text: errorMessage(
          caught,
          'Checkout could not start. Please try again.',
        ),
      })
      setPending(false)
    }
  }

  if (
    !isUuid(id) ||
    (event.isError &&
      event.error instanceof ApiError &&
      event.error.status === 404)
  ) {
    return <EventNotFound />
  }

  if (event.isPending) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading seats"
        className="gutter mx-auto max-w-[1280px] pt-10"
      >
        <div className="h-12 w-1/2 animate-pulse rounded bg-muted" />
        <div className="mt-8 aspect-[16/10] animate-pulse rounded-lg bg-muted" />
      </div>
    )
  }

  if (event.isError) {
    return (
      <div className="gutter mx-auto max-w-xl pt-16">
        <Notice tone="error">{event.error.message}</Notice>
      </div>
    )
  }

  const item = event.data
  const { venue } = item
  const blocker = bookingBlocker(item)
  const pickingInfo = picking ? sections.get(picking) : undefined
  const checkoutLabel = pending
    ? 'Reserving…'
    : free
      ? 'Get free tickets'
      : 'Continue to checkout'

  return (
    // The brand book's colour roles, as in the workspace
    <div className="brand min-h-dvh pb-28 lg:pb-12">
      <div className="gutter mx-auto max-w-[1280px] pt-6">
        <Link
          to={`/events/${item.id}`}
          className="-my-3 inline-flex items-center gap-1.5 py-3 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} size={16} aria-hidden />
          Back to event
        </Link>

        <header className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[clamp(2.5rem,5vw,3.25rem)] leading-[0.98] text-balance">
              Pick your <span className="font-turn">seats</span>
            </h1>
            <p className="text-muted-foreground">
              {item.title} ·{' '}
              <time dateTime={item.start_datetime} className="tabular">
                {formatDateTime(item.start_datetime, item.time_zone)}
              </time>
              {venue && ` · ${venue.name}`}
            </p>
          </div>
          {!blocker && <ConnectionChip state={connection} />}
        </header>

        {blocker ? (
          <Notice className="mt-8">{BLOCKER_MESSAGE[blocker]}</Notice>
        ) : (
          <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
            <section
              aria-label="Seat map"
              className="panel flex min-w-0 flex-col gap-3 p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="m-0 text-sm text-muted-foreground">
                  {listView
                    ? 'Pick seats from the list.'
                    : 'Zoom in and click seats. Click a standing area to choose how many.'}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={listView}
                  onClick={() => setListView(!listView)}
                >
                  {listView ? 'Show the map' : 'Pick from a list'}
                </Button>
              </div>
              {seats.isPending ? (
                <div
                  aria-busy="true"
                  className="aspect-[16/10] animate-pulse rounded-2xl bg-muted"
                />
              ) : seats.isError || !data ? (
                <Notice tone="error">
                  The seat map could not be loaded.{' '}
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => void seats.refetch()}
                  >
                    Try again
                  </button>
                </Notice>
              ) : allSeats.length === 0 ? (
                <Notice>This event has no seats on sale.</Notice>
              ) : listView ? (
                <SeatList
                  seats={allSeats.filter((s) => !s.standing)}
                  selected={selected}
                  onToggle={toggle}
                  disabled={pending || !released}
                />
              ) : (
                <>
                  <LazyVenueMap
                    layout={data.layout}
                    label={`Seat map of ${venue?.name ?? 'the venue'}`}
                    look={look}
                    seatColor={seatColor}
                    ringed={ringed}
                    pickSeats
                    onSeat={onSeat}
                    onSection={onSection}
                    describe={describe}
                    fitKey={item.id}
                    className="aspect-[16/10] min-h-[360px]"
                  />
                  <SeatMapKey tiers={tiers} currency={currency} states="mine" />
                </>
              )}
            </section>

            <div className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
              {picking && pickingInfo && (
                <section
                  aria-label={`Standing: ${picking}`}
                  className="panel p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-[19px] font-semibold">{picking}</h2>
                    <button
                      type="button"
                      onClick={() => setPicking(null)}
                      aria-label="Close"
                      className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                    >
                      <HugeiconsIcon
                        icon={Cancel01Icon}
                        size={16}
                        aria-hidden
                      />
                    </button>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {formatMoney(pickingInfo.price, currency)} each ·{' '}
                    {pickingInfo.left.toLocaleString()} left · no seat numbers
                  </p>
                  <div className="mt-3 inline-flex h-11 items-center rounded-full border-[1.5px] border-foreground">
                    <button
                      type="button"
                      aria-label="One fewer"
                      className="size-11 text-lg font-semibold"
                      onClick={() =>
                        setQuantity(picking, heldIn(picking).length - 1)
                      }
                    >
                      −
                    </button>
                    <output
                      aria-live="polite"
                      className="tabular w-9 text-center font-semibold"
                    >
                      {heldIn(picking).length}
                    </output>
                    <button
                      type="button"
                      aria-label="One more"
                      disabled={pickingInfo.left === 0}
                      className="size-11 text-lg font-semibold disabled:opacity-50"
                      onClick={() =>
                        setQuantity(picking, heldIn(picking).length + 1)
                      }
                    >
                      +
                    </button>
                  </div>
                </section>
              )}

              <section
                aria-label="Your tickets"
                className="panel flex flex-col p-5"
              >
                <div className="flex items-baseline justify-between">
                  <h2 className="text-[19px] font-semibold">Your tickets</h2>
                  <span className="tabular text-sm text-muted-foreground">
                    {count} of {cap}
                  </span>
                </div>
                {message && (
                  <Notice tone={message.tone} className="mt-3">
                    {message.text}
                  </Notice>
                )}
                {count === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    Seats you pick show up here.
                  </p>
                ) : (
                  <ul className="mt-2 flex flex-col">
                    {standingLines.map(([name, places]) => (
                      <TicketLine
                        key={name}
                        label={`${name} × ${places.length}`}
                        price={formatMoney(
                          sumPrices(places.map((spot) => spot.price)),
                          currency,
                        )}
                        onRemove={() => setQuantity(name, 0)}
                        disabled={pending}
                      />
                    ))}
                    {cart.map((seat) => (
                      <TicketLine
                        key={seat.id}
                        label={seatLabel(seat)}
                        hint={seat.tier_name}
                        price={formatMoney(seat.price, currency)}
                        onRemove={() => toggle(seat)}
                        disabled={pending}
                      />
                    ))}
                  </ul>
                )}
                <div className="mt-4 flex items-end justify-between">
                  <span className="text-sm text-muted-foreground">Total</span>
                  <span className="tabular font-display text-[34px] leading-none text-flame-text">
                    {formatMoney(total, currency)}
                  </span>
                </div>
                {count > 0 && held.expiresAt && (
                  <div className="mt-3">
                    <HeldUntil deadline={held.expiresAt} />
                  </div>
                )}
                <Button
                  variant="primary"
                  size="lg"
                  className="mt-4 h-[52px] w-full rounded-full text-[17px]"
                  disabled={count === 0 || pending || busy.size > 0}
                  onClick={() => void checkout()}
                >
                  <SwapLabel>{checkoutLabel}</SwapLabel>
                  <HugeiconsIcon
                    icon={ArrowRight01Icon}
                    size={18}
                    aria-hidden
                  />
                </Button>
                <p className="mt-2.5 text-center text-[13px] text-muted-foreground">
                  No booking fees. What you pick is held for you for 5 minutes.
                </p>
              </section>
            </div>
          </div>
        )}
      </div>

      {/* Phones: total and checkout stay in reach below the map */}
      {!blocker && (
        <div className="gutter fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-4 border-t border-border bg-card/95 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
          <div className="text-sm">
            <span className="block text-muted-foreground">
              {plural(count, 'ticket')}
            </span>
            <span className="tabular font-semibold">
              {formatMoney(total, currency)}
            </span>
          </div>
          <Button
            variant="primary"
            size="lg"
            disabled={count === 0 || pending || busy.size > 0}
            onClick={() => void checkout()}
          >
            <SwapLabel>
              {pending ? 'Reserving…' : free ? 'Get tickets' : 'Continue'}
            </SwapLabel>
          </Button>
        </div>
      )}
    </div>
  )
}

function TicketLine({
  label,
  hint,
  price,
  onRemove,
  disabled,
}: {
  label: string
  hint?: string
  price: string
  onRemove: () => void
  disabled: boolean
}) {
  return (
    <li className="flex items-center gap-3 border-b border-border py-2.5 last:border-b-0">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{label}</span>
        {hint && (
          <span className="block text-[13px] text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <span className="tabular text-[15px]">{price}</span>
      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        aria-label={`Remove ${label}`}
        className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <HugeiconsIcon icon={Cancel01Icon} size={16} aria-hidden />
      </button>
    </li>
  )
}
