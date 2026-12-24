import { HugeiconsIcon } from '@hugeicons/react'
import { Download04Icon } from '@hugeicons/core-free-icons'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Notice } from '@/components/Notice'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { EventMedia } from '@/features/events/components/EventMedia'
import { PostponedFrom } from '@/features/events/components/PostponedFrom'
import { eventPhoto } from '@/features/events/photo'
import { seatLabel } from '@/features/seating/seat-state'
import { errorMessage } from '@/lib/api-client'
import {
  formatDate,
  formatDateTimeLong,
  plural,
  relativeDay,
} from '@/lib/format'
import { isWide } from '@/lib/use-selection'
import { cn } from '@/lib/utils'
import {
  canRefundPostponed,
  canReturnFree,
  downloadTicketPdf,
  ticketStatus,
} from '../api'
import { isFree, isRefunded, type Order } from '../orders'
import { CancelBookingButton } from './CancelBookingButton'
import { CopyCode } from './CopyCode'
import { TicketQr } from './TicketQr'

const COLORS = [
  'bg-(--sand-raised)',
  'ink-panel',
  'bg-flame',
  'ink-panel',
  'bg-(--sand-raised)',
  'ink-panel',
]

// One order. Closed it is a row, or on wide screens a spine when it has a
// place on the shelf (`spine`); open it is the event's photo with the tickets.
export function OrderCard({
  order,
  spine,
  upcoming,
  open,
  focus,
  onOpen,
}: {
  order: Order
  spine?: number
  upcoming: boolean
  open: boolean
  // Opened by the buyer, not by default: move there
  focus: boolean
  onOpen: () => void
}) {
  const { event } = order
  const onShelf = spine !== undefined
  const part = (options: Intl.DateTimeFormatOptions) =>
    event && formatDate(event.start_datetime, options, event.time_zone)

  return (
    <li
      className={cn(
        'relative overflow-hidden rounded-[22px] transition-[flex-grow,translate] duration-600 ease-out motion-reduce:transition-none',
        // Not ink-panel while open: its colours would reach the tickets' panel
        open
          ? 'bg-ink'
          : onShelf
            ? COLORS[spine]
            : 'border border-border bg-card',
        onShelf &&
          // With a row below open, the spines share the shelf
          'lg:min-w-0 lg:basis-[7.6%] lg:rounded-[28px] lg:group-not-has-[article]/shelf:grow',
        onShelf && (open ? 'lg:grow' : 'lg:hover:-translate-y-2'),
      )}
    >
      {!open && (
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'grid w-full grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-x-3 p-4 text-left -outline-offset-4',
            onShelf &&
              'lg:absolute lg:inset-0 lg:flex lg:flex-col lg:px-0 lg:py-5.5',
          )}
        >
          <span
            className={cn(
              'row-span-2 font-display text-[46px] leading-[0.9]',
              onShelf && 'lg:text-[40px] xl:text-[56px] lg:leading-[0.9]',
            )}
          >
            {part({ day: 'numeric' })}
          </span>
          <span
            className={cn(
              'font-display text-xl leading-tight wrap-anywhere',
              onShelf &&
                'lg:order-1 lg:mt-5 lg:min-h-0 lg:flex-1 lg:truncate lg:text-[23px] lg:[writing-mode:vertical-rl] xl:text-[27px]',
            )}
          >
            {order.title}
          </span>
          <span
            className={cn(
              'col-start-2 text-sm whitespace-nowrap',
              onShelf && 'lg:mt-2 lg:text-[13px] xl:text-sm',
            )}
          >
            {event &&
              `${part({ month: 'short' })}, ${part({ weekday: 'short' })}`}
          </span>
          <span
            className={cn(
              'col-start-3 row-span-2 row-start-1 text-[13px] font-semibold whitespace-nowrap',
              onShelf && 'lg:order-2 xl:text-sm',
            )}
          >
            {plural(order.tickets.length, 'ticket')}
          </span>
        </button>
      )}
      {open && <OpenOrder order={order} upcoming={upcoming} focus={focus} />}
    </li>
  )
}

function OpenOrder({
  order,
  upcoming,
  focus,
}: {
  order: Order
  upcoming: boolean
  focus: boolean
}) {
  const { event, tickets } = order
  const heading = useRef<HTMLHeadingElement>(null)
  const free = isFree(order)
  const photo = event && eventPhoto(event)

  // The button that was pressed is gone. On a phone the card that closed above
  // also moved this one, so bring it to the top.
  useEffect(() => {
    if (!focus) return
    heading.current?.focus({ preventScroll: true })
    heading.current
      ?.closest('li')
      ?.scrollIntoView({ block: isWide() ? 'nearest' : 'start' })
  }, [focus])

  return (
    <article
      aria-label={order.title}
      className="@container relative bg-ink pb-2.5 transition-opacity delay-100 duration-400 motion-reduce:transition-none lg:h-160 lg:pb-0 starting:opacity-0"
    >
      <div
        className={cn(
          'absolute inset-x-0 top-0 lg:h-full',
          photo ? 'h-75' : 'h-44 lg:h-3/5',
        )}
      >
        {event && (
          <EventMedia
            event={event}
            eager
            // Without a photo the icon sits beside the tickets, not behind them
            className={cn(
              'size-full rounded-none',
              !photo && 'lg:pr-73 xl:pr-80',
            )}
          />
        )}
        <div
          className={cn(
            'absolute inset-0 bg-linear-to-b from-ink/5 to-ink',
            photo ? 'from-20% lg:to-85% lg:to-ink/95' : 'from-50%',
          )}
        />
      </div>

      <div
        className={cn(
          'ink-panel relative bg-transparent px-4.5 pb-4 lg:absolute lg:bottom-7 lg:left-7 lg:w-[calc(100%-21.5rem)] xl:w-[calc(100%-23.5rem)] lg:p-0',
          photo ? 'pt-26' : 'pt-34',
        )}
      >
        {upcoming && event && (
          <span className="inline-block rounded-full bg-sand/85 px-3.5 py-1.5 text-[15px] font-semibold text-ink backdrop-blur-lg">
            {relativeDay(event.start_datetime, event.time_zone)}
          </span>
        )}
        <h2
          ref={heading}
          tabIndex={-1}
          className="mt-3 mb-2.5 line-clamp-5 font-display text-[clamp(2.125rem,6cqw,3.625rem)] leading-none wrap-anywhere outline-none lg:text-[clamp(1.75rem,5cqw,3rem)] lg:leading-none xl:text-[clamp(2.25rem,6.5cqw,3.625rem)] xl:leading-none"
        >
          <Link
            to={`/events/${order.eventId}`}
            className="underline-offset-4 hover:underline"
          >
            {order.title}
          </Link>
        </h2>
        {event && (
          <p className="text-sm lg:text-[15px]">
            <time dateTime={event.start_datetime}>
              {formatDateTimeLong(event.start_datetime, event.time_zone)}
            </time>
            {event.venue && (
              <span className="block">
                {event.venue.name}, {event.venue.address}, {event.venue.city}
              </span>
            )}
          </p>
        )}
        {event?.postponed_from && (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <PostponedFrom event={event} />
          </p>
        )}
        {event?.status === 'cancelled' ? (
          <Notice tone="warning" className="mt-3">
            {free
              ? 'This event was cancelled.'
              : 'This event was cancelled. Your payment is refunded to the card you used.'}
          </Notice>
        ) : (
          isRefunded(order) && (
            <Notice className="mt-3">
              {free
                ? 'You returned these tickets.'
                : 'You were refunded for these tickets, to the card you used.'}
            </Notice>
          )
        )}
      </div>

      <div className="relative mx-2.5 flex rounded-2xl bg-card p-4 lg:absolute lg:inset-y-5 lg:right-5 lg:mx-0 lg:w-68 lg:overflow-y-auto lg:rounded-[22px] lg:bg-sand/90 lg:backdrop-blur-xl xl:w-75">
        <div className="m-auto flex w-full flex-col items-center text-center">
          <TicketPicker order={order} />
          {event &&
            (free ? canReturnFree(event) : canRefundPostponed(event)) &&
            tickets.some((ticket) => ticket.status === 'valid') &&
            // A ticket already used at the door can't be handed back
            !tickets.some((ticket) => ticket.status === 'used') && (
              <CancelBookingButton order={order} />
            )}
        </div>
      </div>
    </article>
  )
}

// One ticket at a time, starting with the first that still gets someone in
function TicketPicker({ order: { event, tickets } }: { order: Order }) {
  const [picked, setPicked] = useState<string>()
  const ticket =
    tickets.find((item) => item.id === picked) ??
    tickets.find((item) => !ticketStatus(item, event).closed) ??
    tickets[0]
  const status = ticketStatus(ticket, event)
  const pdf = useMutation({ mutationFn: downloadTicketPdf })

  return (
    <>
      {status.closed ? (
        <>
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          <p className="mt-3 max-w-56 text-sm">{status.closed}</p>
        </>
      ) : (
        <>
          <div className="rounded-3xl bg-flame p-3.5">
            <div className="rounded-xl bg-white p-3">
              <TicketQr code={ticket.ticket_code} size={182} />
            </div>
          </div>
          <div className="mt-2">
            <CopyCode code={ticket.ticket_code} />
          </div>
        </>
      )}
      <p className="mt-1 font-medium wrap-anywhere">{seatLabel(ticket)}</p>
      {tickets.length > 1 && (
        <div
          role="group"
          aria-label="Which ticket"
          className="mt-3 flex flex-wrap justify-center gap-2"
        >
          {tickets.map((item, index) => (
            <button
              key={item.id}
              type="button"
              aria-label={`Ticket ${index + 1}, ${seatLabel(item)}`}
              aria-pressed={item === ticket}
              onClick={() => {
                setPicked(item.id)
                pdf.reset()
              }}
              className="tabular size-11 rounded-full border border-ink text-[15px] font-semibold transition-colors hover:bg-ink/10 aria-pressed:bg-ink aria-pressed:text-sand"
            >
              {index + 1}
            </button>
          ))}
        </div>
      )}
      {!status.closed && (
        <Button
          variant="ghost"
          className="mt-2 h-11 underline underline-offset-4"
          onClick={() => pdf.mutate(ticket)}
          disabled={pdf.isPending}
        >
          <HugeiconsIcon icon={Download04Icon} size={18} aria-hidden />
          {pdf.isPending ? 'Preparing PDF…' : 'Download PDF'}
        </Button>
      )}
      {pdf.isError && (
        <Notice tone="error" className="mt-2">
          {errorMessage(pdf.error, 'The PDF could not be downloaded.')}
        </Notice>
      )}
    </>
  )
}
