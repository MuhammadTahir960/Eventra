import { BackLink } from '@/components/BackLink'
import { HugeiconsIcon } from '@hugeicons/react'
import { LazyVenueMap } from '../map/LazyVenueMap'
import { Cancel01Icon, CheckmarkCircle02Icon } from '@hugeicons/core-free-icons'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { LoadingBlock } from '@/components/LoadingBlock'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { Notice } from '@/components/Notice'
import { Segmented } from '@/components/Segmented'
import { SwapLabel } from '@/components/SwapLabel'
import { Button } from '@/components/ui/button'
import { useEvent } from '@/features/events/hooks'
import { BLOCKER_MESSAGE, bookingBlocker } from '@/features/events/status'
import { ApiError, errorMessage, isNotFound } from '@/lib/api-client'
import { formatDateTime, formatMoney, plural } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import { sumPrices, toCents } from '@/lib/money'
import { isWide } from '@/lib/use-selection'
import { cn } from '@/lib/utils'
import { seatingApi } from '../api'
import { QuantityStepper } from '../components/QuantityStepper'
import { SeatList } from '../components/SeatList'
import { SeatMapKey } from '../components/SeatMapKey'
import { readSeatMap } from '../event-map'
import { useLiveSeats, type ConnectionState } from '../hooks'
import { bySeatOrder, seatKey, type SeatPlace, type Section } from '../map/core'
import { eventSeatColor, eventSectionLook } from '../map/look'
import type { SectionLook } from '../map/VenueMap'
import { lostHolds, seatLabel } from '../seat-state'
import { MAX_SEATS_PER_HOLD, type EventSeat } from '../types'
import { usePageTitle } from '@/lib/use-page-title'
import { EventNotFound } from '@/features/events/components/EventNotFound'
import { hasExpired, saveCheckoutContext } from '@/features/bookings/api'
import { HeldUntil } from '@/features/bookings/components/HeldUntil'
import { useHasPassed } from '@/features/bookings/hooks'
import { useMyTickets } from '@/features/tickets/api'

// Room the floating panels take at the map's edges on wide screens
const PANEL_INSET = { top: 124, right: 392, bottom: 60 }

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
        live
          ? 'bg-success-bg text-success max-[22.5rem]:sr-only'
          : 'bg-muted text-muted-foreground',
      )}
    >
      {live && (
        <HugeiconsIcon icon={CheckmarkCircle02Icon} size={14} aria-hidden />
      )}
      {CONNECTION_TEXT[state]}
    </span>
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
  const [view, setView] = useState<'map' | 'list'>('map')
  const listView = view === 'list'
  const [message, setMessage] = useState<{
    tone: 'error' | 'warning'
    text: string
  } | null>(null)
  const [pending, setPending] = useState(false)

  const data = seats.data
  const allSeats = useMemo(() => data?.seats ?? [], [data])
  const map = useMemo(() => readSeatMap(data), [data])
  const {
    sections,
    tiers,
    byKey,
    closedSections: closed,
    colorOfTier: colorOf,
  } = map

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
  const free = count > 0 && toCents(total) === 0
  // The limit covers tickets this buyer already has for the event.
  // shortcut: reads their first 50 upcoming tickets, filter by event in the API
  // if buyers get more; the server's own check still holds
  const owned =
    useMyTickets('upcoming', 1).data?.results.filter((t) => t.event_id === id)
      .length ?? 0
  const eventLimit = event.data?.max_tickets_per_buyer ?? MAX_SEATS_PER_HOLD
  const cap = Math.max(0, Math.min(MAX_SEATS_PER_HOLD, eventLimit - owned))
  const limitText = `This event allows ${plural(eventLimit, 'ticket')} per person${owned > 0 ? `, and you already have ${owned}` : ''}.`
  const currency = event.data?.currency

  const capMessage = useCallback(
    () =>
      setMessage({
        tone: 'warning',
        text:
          cap < MAX_SEATS_PER_HOLD
            ? limitText
            : `You can book up to ${cap} tickets at a time.`,
      }),
    [cap, limitText],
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
      text: 'Some seats could not be released. Try again.',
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
      const ended = hasExpired(caught)
      if (ended) void seats.refetch()
      setMessage({
        tone: ended ? 'warning' : 'error',
        text: ended
          ? 'Your hold has ended. Pick your seats again.'
          : errorMessage(caught, 'Checkout could not start. Please try again.'),
      })
      setPending(false)
    }
  }

  if (!isUuid(id) || isNotFound(event.error)) {
    return <EventNotFound />
  }

  if (failedToLoad(event)) {
    return (
      <div className="gutter mx-auto max-w-xl pt-16">
        <LoadError query={event} />
      </div>
    )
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

  const item = event.data
  const { venue } = item
  const blocker = bookingBlocker(item)
  const pickingInfo = picking ? sections.get(picking) : undefined
  const checkoutLabel = pending
    ? 'Reserving…'
    : free
      ? 'Get free tickets'
      : 'Continue to checkout'

  const backLink = <BackLink to={`/events/${item.id}`}>Back to event</BackLink>
  const title = (
    <div className="min-w-0 flex-1">
      <h1
        title={item.title}
        className="truncate font-display text-[22px] leading-tight lg:text-[26px]"
      >
        <span className="sr-only">Choose seats: </span>
        {item.title}
      </h1>
      <p className="truncate text-sm text-muted-foreground">
        <time dateTime={item.start_datetime} className="tabular">
          {formatDateTime(item.start_datetime, item.time_zone)}
        </time>
        {venue && ` · ${venue.name}`}
      </p>
    </div>
  )

  if (blocker) {
    return (
      <div className="gutter mx-auto flex max-w-[1264px] flex-col gap-3 pt-4">
        {backLink}
        {title}
        <Notice className="mt-3">{BLOCKER_MESSAGE[blocker]}</Notice>
      </div>
    )
  }

  // The map is the page. On wide screens the panels float over it; on phones
  // they stack above and below it, so nothing covers a seat
  return (
    <div className="relative flex h-[calc(100dvh-4rem-1px)] min-h-140 flex-col bg-muted">
      <div className="z-10 flex flex-wrap items-center gap-x-5 bg-card px-4 pt-2 pb-3 max-lg:border-b max-lg:border-border lg:panel lg:absolute lg:top-5 lg:right-[26.5rem] lg:left-8 lg:py-3 lg:pr-4 lg:pl-5 xl:flex-nowrap">
        {backLink}
        <div className="flex items-center gap-3 max-xl:ml-auto xl:order-last">
          <ConnectionChip state={connection} />
          <Segmented
            label="Pick seats from"
            options={[
              { value: 'map', label: 'Map' },
              { value: 'list', label: 'List' },
            ]}
            current={view}
            onChange={setView}
          />
        </div>
        <div className="flex min-w-0 max-xl:w-full xl:flex-1">{title}</div>
      </div>

      {!listView && data && allSeats.length > 0 && (
        <SeatMapKey
          tiers={tiers}
          currency={currency}
          states="mine"
          className="z-10 border-border bg-card px-4 py-2.5 max-lg:flex-nowrap max-lg:overflow-x-auto max-lg:border-b max-lg:whitespace-nowrap lg:absolute lg:bottom-5 lg:left-8 lg:max-w-[calc(100%-32rem)] lg:rounded-3xl lg:border lg:px-5 lg:py-3.5 lg:shadow-(--surface-shadow)"
        />
      )}

      <section
        aria-label={listView ? 'Seat list' : 'Seat map'}
        className="relative min-h-0 flex-1 lg:absolute lg:inset-0 lg:[&_.leaflet-right]:right-[25.875rem]! lg:[&_.leaflet-bottom]:bottom-2.5!"
      >
        {seats.isPending ? (
          <LoadingBlock
            label="Loading the seat map"
            className="absolute inset-0"
          />
        ) : seats.isError || !data ? (
          <LoadError
            query={seats}
            fallback="The seat map could not be loaded."
            className="m-4 lg:mt-38 xl:mt-30 lg:mr-[26.5rem] lg:ml-8"
          />
        ) : allSeats.length === 0 ? (
          <Notice className="m-4 lg:mt-38 xl:mt-30 lg:mr-[26.5rem] lg:ml-8">
            This event has no seats on sale.
          </Notice>
        ) : listView ? (
          <div className="absolute inset-0 lg:top-40 lg:right-[26.5rem] lg:bottom-5 lg:left-8 xl:top-30">
            <SeatList
              seats={allSeats}
              map={map}
              currency={currency}
              selected={selected}
              busy={busy}
              onToggle={toggle}
              quantityIn={(name) => heldIn(name).length}
              onQuantity={setQuantity}
              disabled={pending || !released}
            />
          </div>
        ) : (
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
            inset={isWide() ? PANEL_INSET : undefined}
            className="absolute inset-0 rounded-none"
          />
        )}
      </section>

      <div className="z-10 flex max-h-[62%] max-lg:[@media(max-height:40rem)]:max-h-[54%] shrink-0 max-lg:overflow-y-auto flex-col gap-3 lg:absolute lg:top-5 lg:right-8 lg:max-h-[calc(100%-2.5rem)] lg:w-92 lg:gap-4">
        {!listView && picking && pickingInfo && (
          <section
            aria-label={`Standing: ${picking}`}
            className="panel p-5 max-lg:mx-3"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-[19px] font-semibold">{picking}</h2>
              <button
                type="button"
                onClick={() => setPicking(null)}
                aria-label="Close"
                className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={16} aria-hidden />
              </button>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {formatMoney(pickingInfo.price, currency)} each ·{' '}
              {pickingInfo.left.toLocaleString()} left · no seat numbers
            </p>
            <div className="mt-3">
              <QuantityStepper
                section={picking}
                quantity={heldIn(picking).length}
                left={pickingInfo.left}
                onChange={(quantity) => setQuantity(picking, quantity)}
              />
            </div>
          </section>
        )}

        <section
          aria-label="Your tickets"
          className="panel flex flex-col p-4 max-lg:shrink-0 lg:min-h-0 max-lg:rounded-b-none max-lg:pb-[max(1rem,env(safe-area-inset-bottom))] lg:p-5"
        >
          <div className="flex items-baseline justify-between">
            <h2 className="text-[19px] font-semibold">Your tickets</h2>
            <span className="tabular text-sm text-muted-foreground">
              {count} of {cap}
            </span>
          </div>
          {owned > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              You already have {plural(owned, 'ticket')} for this event.
            </p>
          )}
          {message && (
            <Notice tone={message.tone} className="mt-3">
              {message.text}
            </Notice>
          )}
          {count === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              {`Pick seats ${listView ? 'from the list' : 'on the map'}.${allSeats.some((s) => s.standing) ? ' In a standing area, choose how many.' : ''}`}
            </p>
          ) : (
            <ul className="mt-2 flex min-h-12 flex-col overflow-y-auto max-lg:max-h-32 max-lg:[@media(max-height:40rem)]:max-h-16 overscroll-contain">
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
          {count > 0 && (
            <>
              <div className="mt-3 flex items-end justify-between border-t border-border pt-3">
                <span className="text-sm text-muted-foreground">Total</span>
                <span className="tabular font-display text-[28px] leading-none lg:text-[34px]">
                  {formatMoney(total, currency)}
                </span>
              </div>
              {held.expiresAt && (
                <div className="mt-2.5">
                  <HeldUntil deadline={held.expiresAt} />
                </div>
              )}
              <Button
                size="lg"
                className="mt-3 w-full"
                disabled={pending || busy.size > 0}
                onClick={() => void checkout()}
              >
                <SwapLabel>{checkoutLabel}</SwapLabel>
              </Button>
            </>
          )}
          <p
            className={cn(
              'mt-2.5 text-[13px] text-muted-foreground',
              count > 0 && 'text-center max-lg:hidden',
            )}
          >
            What you pick is held for you for 5 minutes.
          </p>
        </section>
      </div>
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
