import { NO_PAYEE } from '../constants'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { LoadingBlock } from '@/components/LoadingBlock'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { Notice } from '@/components/Notice'
import { StatusBadge } from '@/components/StatusBadge'
import { TableFrame } from '@/components/TableFrame'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { DATE_DAY_MONTH } from '@/lib/constants'
import {
  countryName,
  formatDate,
  formatMoney,
  formatPercent,
} from '@/lib/format'
import {
  useCompletedEvents,
  type CompletedEvent,
  type Place,
  type Scope,
} from '../api'
import { FIRST_COMPLETED, PAYOUT_LABEL } from '../constants'
import { salesPath } from '../paths'

const MORE = 5
const SHORT_DATE: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
}

function Payout({ event }: { event: CompletedEvent }) {
  const status = event.payout_status
  if (status === 'settled' && event.settled_at)
    return <span>Paid {formatDate(event.settled_at, DATE_DAY_MONTH)}</span>
  if (status === 'ready' || status === 'failed')
    return (
      <StatusBadge tone={status === 'ready' ? 'warning' : 'danger'}>
        {PAYOUT_LABEL[status]}
      </StatusBadge>
    )
  return <span className="text-muted-foreground">{PAYOUT_LABEL[status]}</span>
}

// "PK" or "PK|Karachi" in the select; country and city are the API's filters
function placeValue(place: Partial<Place>): string {
  return place.city ? `${place.country}|${place.city}` : (place.country ?? '')
}

export function CompletedEvents({
  scope,
  locations,
}: {
  scope: Scope
  locations: Place[]
}) {
  const [place, setPlace] = useState<Partial<Place>>({})
  const [limit, setLimit] = useState(FIRST_COMPLETED.limit)
  const events = useCompletedEvents(scope, {
    country: place.country ?? '',
    city: place.city ?? '',
    limit,
  })
  const countries = [...new Set(locations.map((spot) => spot.country))]

  function choose(value: string) {
    const [country, city] = value.split('|')
    setPlace(value ? { country, city } : {})
    setLimit(FIRST_COMPLETED.limit)
  }

  return (
    <section aria-labelledby="completed-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="completed-title" className="font-display text-[22px]">
          Latest completed events
        </h2>
        <div className="flex items-center gap-2.5">
          <label
            htmlFor="completed-location"
            className="text-sm font-semibold text-muted-foreground"
          >
            Location
          </label>
          <NativeSelect
            id="completed-location"
            className="h-11 min-w-52 rounded-full bg-muted"
            value={placeValue(place)}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">All locations</option>
            {countries.map((country) => (
              <optgroup key={country} label={countryName(country)}>
                <option value={country}>All of {countryName(country)}</option>
                {locations
                  .filter((spot) => spot.country === country)
                  .map((spot) => (
                    <option key={spot.city} value={placeValue(spot)}>
                      {spot.city}
                    </option>
                  ))}
              </optgroup>
            ))}
          </NativeSelect>
        </div>
      </div>

      {failedToLoad(events) ? (
        <LoadError
          query={events}
          fallback="Completed events could not be loaded."
        />
      ) : !events.data ? (
        <LoadingBlock label="Loading completed events" className="h-64" />
      ) : events.data.count === 0 ? (
        <Notice>No completed events here yet.</Notice>
      ) : (
        <>
          <TableFrame dimmed={events.isPlaceholderData}>
            <caption className="sr-only">
              Latest completed events, newest first
            </caption>
            <thead>
              <tr>
                <th scope="col">Event</th>
                {scope === 'admin' && <th scope="col">Paid to</th>}
                <th scope="col" className="num">
                  Gross sales
                </th>
                <th scope="col" className="num">
                  {scope === 'admin' ? 'Eventra keeps' : 'Your share'}
                </th>
                <th scope="col" className="num">
                  Sold
                </th>
                <th scope="col" className="num">
                  Attended
                </th>
                <th scope="col">Payout</th>
              </tr>
            </thead>
            <tbody>
              {events.data.results.map((event) => (
                <tr key={event.id}>
                  <td>
                    <Link
                      to={salesPath(scope, event.id)}
                      className="font-semibold text-foreground underline-offset-4 hover:underline"
                    >
                      {event.title}
                    </Link>
                    <span className="block text-[13px] text-muted-foreground">
                      {event.city}, {countryName(event.country)} ·{' '}
                      {formatDate(
                        event.start_datetime,
                        SHORT_DATE,
                        event.time_zone,
                      )}
                    </span>
                  </td>
                  {scope === 'admin' && <td>{event.payee || NO_PAYEE}</td>}
                  <td className="num">
                    {formatMoney(event.gross_revenue, event.currency)}
                  </td>
                  <td className="num font-semibold">
                    {formatMoney(
                      scope === 'admin'
                        ? event.platform_fee!
                        : event.net_amount,
                      event.currency,
                    )}
                  </td>
                  <td className="num">
                    {formatPercent(event.tickets_sold, event.capacity)}
                    <span className="block text-[12px] text-muted-foreground">
                      {event.tickets_sold} of {event.capacity}
                    </span>
                  </td>
                  <td className="num">
                    {formatPercent(event.attended, event.tickets_kept)}
                    <span className="block text-[12px] text-muted-foreground">
                      {event.attended} of {event.tickets_kept}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    <Payout event={event} />
                  </td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
          <div className="flex flex-wrap items-center gap-4">
            {events.data.next && (
              <Button
                variant="outline"
                className="rounded-full"
                disabled={events.isFetching}
                onClick={() => setLimit((current) => current + MORE)}
              >
                Show {MORE} more
              </Button>
            )}
            <span className="tabular text-sm text-muted-foreground">
              Showing {events.data.results.length} of {events.data.count}
            </span>
          </div>
        </>
      )}
    </section>
  )
}
