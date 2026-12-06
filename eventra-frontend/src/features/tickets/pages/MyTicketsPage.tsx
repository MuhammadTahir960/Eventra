import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { Pagination } from '@/components/Pagination'
import { pageParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { StatusBadge } from '@/components/StatusBadge'
import { TicketStub } from '@/components/TicketStub'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { PostponedFrom } from '@/features/events/components/PostponedFrom'
import { compareNatural } from '@/features/seating/layout/layout'
import type { EventItem } from '@/features/events/types'
import { errorMessage } from '@/lib/api-client'
import { formatDateTimeLong } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  TICKET_STATUS,
  useEventsById,
  useMyTickets,
  canRefundPostponed,
  canReturnFree,
  useCancelBooking,
  type Ticket,
} from '../api'
import { usePageTitle } from '@/lib/use-page-title'

type Tab = 'upcoming' | 'past'

interface Order {
  booking: string
  eventId: string
  title: string
  event: EventItem | undefined
  tickets: Ticket[]
}

// Tickets arrive flat; people think in orders: one event, several seats
function groupByOrder(
  tickets: Ticket[],
  events: Map<string, EventItem>,
): Order[] {
  const orders = new Map<string, Order>()
  for (const ticket of tickets) {
    const order = orders.get(ticket.booking) ?? {
      booking: ticket.booking,
      eventId: ticket.event_id,
      title: ticket.event_title,
      event: events.get(ticket.event_id),
      tickets: [],
    }
    order.tickets.push(ticket)
    orders.set(ticket.booking, order)
  }
  for (const order of orders.values()) {
    order.tickets.sort(
      (a, b) =>
        compareNatural(a.section, b.section) ||
        compareNatural(a.row_label, b.row_label) ||
        a.seat_number - b.seat_number,
    )
  }
  return [...orders.values()]
}

// Every ticket cancelled: the order was refunded (event cancelled, or the
// buyer took a refund for a postponed event)
function isRefunded(order: Order): boolean {
  return order.tickets.every((ticket) => ticket.status === 'cancelled')
}

function isFree(order: Order): boolean {
  return order.tickets.every((ticket) => Number(ticket.price) === 0)
}

function CancelBookingButton({ order }: { order: Order }) {
  const [open, setOpen] = useState(false)
  const request = useCancelBooking()
  const free = isFree(order)
  const which =
    order.tickets.length === 1
      ? 'Your ticket'
      : `All ${order.tickets.length} tickets`

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) request.reset()
      }}
      trigger={
        <Button variant="outline" size="sm" className="mt-3 w-fit">
          {free ? "Can't go? Return tickets" : 'Request a refund'}
        </Button>
      }
      title={free ? 'Return these tickets?' : 'Refund these tickets?'}
      description={
        free
          ? `${which} for "${order.title}" will be cancelled so someone else can have the seats. This can't be undone.`
          : `${which} for "${order.title}" will be cancelled and everything you paid goes back on your card. This can't be undone.`
      }
      confirmLabel={free ? 'Return my tickets' : 'Refund my tickets'}
      destructive
      pending={request.isPending}
      onConfirm={() =>
        request.mutate(order.booking, {
          onSuccess: () => {
            setOpen(false)
            if (free) toast.success('Tickets returned')
            else
              toast.success('Refund on its way', {
                description: 'It goes back to the card you paid with.',
              })
          },
        })
      }
    >
      {request.isError && (
        <Notice tone="error">
          {errorMessage(request.error, 'The refund could not be requested.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

export function MyTicketsPage() {
  usePageTitle('My tickets')
  // The tab is in the URL (?tab=past) so back and reload keep it
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'past' ? 'past' : 'upcoming'
  const page = pageParam(params.get('page'))
  function show(nextTab: Tab, nextPage: number) {
    setParams(listParams({ tab: nextTab === 'past' && 'past', page: nextPage }))
  }
  const setTab = (next: Tab) => show(next, 1)
  const tickets = useMyTickets(tab, page)
  const list = useMemo(() => tickets.data?.results ?? [], [tickets.data])
  const eventIds = useMemo(
    () => [...new Set(list.map((t) => t.event_id))],
    [list],
  )
  const events = useEventsById(eventIds)

  const orders = useMemo(
    () => groupByOrder(list, events.byId),
    [list, events.byId],
  )
  // The server splits the tabs and orders them; grouping keeps that order
  const shown = orders.sort((a, b) => {
    const at = a.event ? new Date(a.event.start_datetime).getTime() : 0
    const bt = b.event ? new Date(b.event.start_datetime).getTime() : 0
    return tab === 'past' ? bt - at : at - bt
  })

  return (
    <div className="gutter mx-auto flex max-w-[960px] flex-col gap-8 pt-10 sm:pt-14">
      <PageHeader title="My tickets" />

      <div
        role="group"
        aria-label="Show tickets"
        className="inline-flex w-fit rounded-full border border-border bg-card p-1"
      >
        {(['upcoming', 'past'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              'h-8 rounded-full px-4 text-sm transition-colors',
              tab === value
                ? 'bg-ink text-paper'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {value === 'upcoming' ? 'Upcoming' : 'Past'}
          </button>
        ))}
      </div>

      {tickets.isError ? (
        <Notice tone="error">
          {tickets.error.message}{' '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => void tickets.refetch()}
          >
            Try again
          </button>
        </Notice>
      ) : tickets.isPending || (eventIds.length > 0 && events.isPending) ? (
        <div
          aria-busy="true"
          aria-label="Loading tickets"
          className="flex flex-col gap-4"
        >
          {Array.from({ length: 2 }, (_, index) => (
            <div
              key={index}
              className="h-48 animate-pulse rounded-lg bg-muted"
            />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          title={tab === 'upcoming' ? 'No upcoming tickets' : 'No past tickets'}
          body={
            tab === 'upcoming'
              ? 'Tickets you buy show up here, ready to scan at the door.'
              : 'Events you have attended will be listed here.'
          }
          action={
            tab === 'upcoming' && (
              <ButtonLink to="/events">Find an event</ButtonLink>
            )
          }
        />
      ) : (
        <ul className="flex flex-col gap-5">
          {shown.map((order) => {
            const venue = order.event?.venue
            return (
              <li key={order.booking}>
                <TicketStub
                  as="article"
                  aria-label={order.title}
                  stub={
                    <ul className="flex flex-col">
                      {order.tickets.map((ticket) => {
                        const status = TICKET_STATUS[ticket.status]
                        return (
                          <li
                            key={ticket.id}
                            className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0"
                          >
                            <span className="min-w-0">
                              <span className="block font-medium">
                                {ticket.section}, row {ticket.row_label}, seat{' '}
                                {ticket.seat_number}
                              </span>
                              <span className="tabular block text-[13px] text-muted-foreground">
                                {ticket.ticket_code}
                              </span>
                            </span>
                            <span className="flex items-center gap-3">
                              <StatusBadge tone={status.tone}>
                                {status.label}
                              </StatusBadge>
                              <ButtonLink
                                variant="outline"
                                size="sm"
                                to={`/tickets/${ticket.id}`}
                              >
                                Show ticket
                              </ButtonLink>
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  }
                >
                  <div className="flex flex-col gap-1">
                    {order.event && (
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <time
                          dateTime={order.event.start_datetime}
                          className="tabular text-[13px] font-medium text-ember-deep"
                        >
                          {formatDateTimeLong(
                            order.event.start_datetime,
                            order.event.time_zone,
                          )}
                        </time>
                        <PostponedFrom event={order.event} />
                      </span>
                    )}
                    <h2 className="font-display text-[30px] leading-tight wrap-anywhere">
                      <Link
                        to={`/events/${order.eventId}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {order.title}
                      </Link>
                    </h2>
                    {venue && (
                      <p className="text-sm text-muted-foreground">
                        {venue.name}, {venue.address}, {venue.city}
                      </p>
                    )}
                    {order.event?.status === 'cancelled' ? (
                      <Notice tone="warning" className="mt-3">
                        {isFree(order)
                          ? 'This event was cancelled.'
                          : 'This event was cancelled. Your payment is refunded to the card you used.'}
                      </Notice>
                    ) : (
                      isRefunded(order) && (
                        <Notice className="mt-3">
                          {isFree(order)
                            ? 'You returned these tickets.'
                            : 'You were refunded for these tickets, to the card you used.'}
                        </Notice>
                      )
                    )}
                    {order.event &&
                      (isFree(order)
                        ? canReturnFree(order.event)
                        : canRefundPostponed(order.event)) &&
                      order.tickets.some((t) => t.status === 'valid') &&
                      // A ticket already used at the door can't be handed back
                      !order.tickets.some((t) => t.status === 'used') && (
                        <CancelBookingButton order={order} />
                      )}
                  </div>
                </TicketStub>
              </li>
            )
          })}
        </ul>
      )}
      {tickets.data && (
        <Pagination
          page={page}
          count={tickets.data.count}
          hasPrevious={Boolean(tickets.data.previous)}
          hasNext={Boolean(tickets.data.next)}
          onPage={(next) => show(tab, next)}
        />
      )}
    </div>
  )
}
