import type { Scope } from '@/features/dashboards/api'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { LoadingBlock } from '@/components/LoadingBlock'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { SearchForm } from '@/components/SearchForm'
import { StatusBadge } from '@/components/StatusBadge'
import { TableFrame } from '@/components/TableFrame'
import { SoldBar } from '@/features/dashboards/components/SoldBar'
import { PAYOUT_LABEL } from '@/features/dashboards/constants'
import { EVENT_STATUS } from '@/features/events/status'
import { useEvent } from '@/features/events/hooks'
import { eventPlaceholder } from '@/features/events/placeholder'
import {
  formatDateTime,
  formatMoney,
  formatPercent,
  plural,
} from '@/lib/format'
import { toCents } from '@/lib/money'
import { PostponedFrom } from '@/features/events/components/PostponedFrom'
import { usePageTitle } from '@/lib/use-page-title'
import { ORGANIZER_SHARE_PERCENT } from '@/lib/constants'
import { useEventSales, useEventTickets } from '../api'

function Total({
  label,
  value,
  note,
  flame = false,
}: {
  label: string
  value: string
  note: string
  flame?: boolean
}) {
  return (
    <div className="flex flex-[1_1_9.5rem] flex-col gap-1 py-3.5 pr-5">
      <dt className="text-caption font-semibold text-muted-foreground">
        {label}
      </dt>
      <dd
        className={`font-display tabular text-[clamp(1.625rem,2.4vw,2rem)] leading-none ${flame ? 'text-flame-text' : ''}`}
      >
        {value}
      </dd>
      <dd className="text-sm text-muted-foreground">{note}</dd>
    </div>
  )
}

const FIRST_TICKETS = { page: 1, search: '' }

function Tickets({
  id,
  currency,
  timeZone,
}: {
  id: string
  currency: string
  // The venue's; unset until the event has loaded
  timeZone?: string
}) {
  const [filters, setFilters] = useState(FIRST_TICKETS)
  const tickets = useEventTickets(id, filters)

  return (
    <section aria-labelledby="tickets-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="tickets-title" className="font-display text-title">
          Every ticket
        </h2>
        <div className="w-full sm:w-96">
          <SearchForm
            id="ticket-search"
            label="Search by name or ticket code"
            placeholder="Name or ticket code…"
            value={filters.search}
            onSearch={(search) => setFilters({ page: 1, search })}
          />
        </div>
      </div>

      {failedToLoad(tickets) ? (
        <LoadError query={tickets} fallback="Tickets could not be loaded." />
      ) : !tickets.data ? (
        <LoadingBlock label="Loading tickets" className="h-48" />
      ) : tickets.data.count === 0 ? (
        <EmptyState
          outline="rows"
          title={filters.search ? 'No one by' : 'No tickets sold'}
          turn={filters.search ? 'that name.' : 'yet.'}
          body={filters.search ? 'Try another name or code.' : undefined}
        />
      ) : (
        <>
          <TableFrame dimmed={tickets.isPlaceholderData}>
            <caption className="sr-only">Every ticket, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Ticket code</th>
                <th scope="col">Name</th>
                <th scope="col">Seat</th>
                <th scope="col">Bought</th>
                <th scope="col">Checked in</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {tickets.data.results.map((ticket) => (
                <tr key={ticket.id}>
                  <td className="tabular font-semibold whitespace-nowrap">
                    {ticket.ticket_code}
                  </td>
                  <td className="whitespace-nowrap">{ticket.buyer_name}</td>
                  <td className="whitespace-nowrap">{ticket.seat}</td>
                  <td className="tabular whitespace-nowrap text-muted-foreground">
                    {formatDateTime(ticket.bought_at)}
                  </td>
                  <td className="tabular whitespace-nowrap">
                    {ticket.used_at ? (
                      formatDateTime(ticket.used_at, timeZone)
                    ) : (
                      <span className="text-muted-foreground">
                        {ticket.status === 'used'
                          ? 'Yes'
                          : ticket.status === 'refunded'
                            ? 'Can’t be scanned'
                            : 'Not scanned'}
                      </span>
                    )}
                  </td>
                  <td>
                    {ticket.status === 'refunded' ? (
                      <StatusBadge tone="warning">Refunded</StatusBadge>
                    ) : (
                      'Sold'
                    )}
                  </td>
                  <td className="num">
                    {formatMoney(ticket.price, currency)}
                    {toCents(ticket.refunded) > 0 && (
                      <span className="block text-caption text-muted-foreground">
                        {formatMoney(ticket.refunded, currency)} refunded
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
          <Pagination
            page={filters.page}
            data={tickets.data}
            onPage={(page) => setFilters({ ...filters, page })}
          />
        </>
      )}
      <p className="text-caption text-muted-foreground">
        Names come from each buyer’s account. Emails stay private.
      </p>
    </section>
  )
}

export function EventSalesPage({ scope = 'organizer' }: { scope?: Scope }) {
  const { id } = useParams()
  const event = useEvent(id)
  usePageTitle(event.data ? `Sales: ${event.data.title}` : 'Sales')
  const sales = useEventSales(id)
  // Asked for with the summary, not after it: the ticket list needs the
  // summary's currency before it can show, but not before it can load
  useEventTickets(id, FIRST_TICKETS)

  const placeholder = eventPlaceholder(id, sales, {
    fallback: 'Sales could not be loaded.',
  })
  if (placeholder) return placeholder

  const data = sales.data
  const status = event.data && EVENT_STATUS[event.data.status]

  return (
    <div className="flex flex-col gap-9">
      <div className="flex flex-col gap-2">
        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link
            to={scope === 'admin' ? '/admin' : '/organizer/events'}
            className="link py-3"
          >
            {scope === 'admin' ? 'Dashboard' : 'My events'}
          </Link>
          <span aria-hidden className="mx-2">
            /
          </span>
          <span aria-current="page">Sales report</span>
        </nav>
        <PageHeader
          size="md"
          title={event.data?.title ?? 'Sales report'}
          description={
            event.data && (
              <>
                {formatDateTime(
                  event.data.start_datetime,
                  event.data.time_zone,
                )}
                {status && (
                  <StatusBadge tone={status.tone} className="ml-3 align-middle">
                    {status.label}
                  </StatusBadge>
                )}
                {event.data.postponed_from && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    <PostponedFrom event={event.data} />
                  </span>
                )}
              </>
            )
          }
        />
      </div>

      {!data ? (
        <LoadingBlock label="Loading sales" className="h-64" />
      ) : (
        <>
          <section aria-label="Totals" className="flex flex-col gap-2">
            <dl className="flex flex-wrap border-y border-border">
              <Total
                label="Tickets sold"
                value={data.tickets_sold.toLocaleString()}
                note={`of ${data.capacity.toLocaleString()}, ${formatPercent(data.tickets_sold, data.capacity)}`}
              />
              <Total
                label="Gross sales"
                value={formatMoney(data.gross_revenue, data.currency)}
                note="Card fees included"
              />
              <Total
                label="Refunded"
                value={formatMoney(data.refunded, data.currency)}
                note={`${plural(data.tickets_refunded, 'ticket')} refunded in full`}
              />
              <Total
                label="Attended"
                value={data.attended.toLocaleString()}
                note={`of ${plural(data.tickets_kept, 'ticket')}, ${formatPercent(data.attended, data.tickets_kept)}`}
              />
              <Total
                label={scope === 'admin' ? 'Organizer’s share' : 'Your share'}
                value={formatMoney(data.net_amount, data.currency)}
                note={PAYOUT_LABEL[data.payout_status]}
                flame
              />
            </dl>
            {(data.payout_status === 'waiting' ||
              data.payout_status === 'ready') && (
              <p className="max-w-[65ch] text-caption text-muted-foreground">
                {scope === 'admin' ? 'The organizer’s share' : 'Your share'} is{' '}
                {ORGANIZER_SHARE_PERCENT}% of what stays after refunds. The
                exact amount is set when the payout is created after the event,
                and an Eventra admin sends it.
              </p>
            )}
          </section>

          {data.tiers.length > 0 && (
            <section
              aria-labelledby="types-title"
              className="flex flex-col gap-3"
            >
              <h2 id="types-title" className="font-display text-title">
                Sales by ticket type
              </h2>
              <TableFrame>
                <thead>
                  <tr>
                    <th scope="col">Ticket type</th>
                    <th scope="col" className="num">
                      Price
                    </th>
                    <th scope="col" className="w-2/5">
                      Sold
                    </th>
                    <th scope="col" className="num">
                      Gross sales
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.tiers.map((tier) => (
                    <tr key={tier.name}>
                      <th scope="row" className="font-semibold text-foreground">
                        {tier.name}
                      </th>
                      <td className="num">
                        {formatMoney(tier.price, data.currency)}
                      </td>
                      <td>
                        <SoldBar sold={tier.sold} capacity={tier.capacity} />
                      </td>
                      <td className="num">
                        {formatMoney(tier.gross_revenue, data.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
            </section>
          )}

          {id && (
            <Tickets
              id={id}
              currency={data.currency}
              timeZone={event.data?.time_zone}
            />
          )}
        </>
      )}
    </div>
  )
}
