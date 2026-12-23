import { NO_PAYEE } from '../constants'
import { Link } from 'react-router-dom'
import { StatusBadge } from '@/components/StatusBadge'
import { EVENT_STATUS } from '@/features/events/status'
import { formatDate, formatDateTime, relativeDay } from '@/lib/format'
import type { Scope, UpcomingEvent } from '../api'
import { doorIsOpen, doorPath, salesPath } from '../paths'
import { SoldBar } from './SoldBar'

export function UpcomingList({
  events,
  scope,
}: {
  events: UpcomingEvent[]
  scope: Scope
}) {
  return (
    <ul className="border-t border-border">
      {events.map((event) => {
        const status = EVENT_STATUS[event.status]
        const zone = event.time_zone
        return (
          <li
            key={event.id}
            className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-border py-2.5"
          >
            <div className="flex min-w-0 flex-[2_1_320px] items-center gap-3.5">
              <div
                aria-hidden
                className="flex size-14 shrink-0 flex-col items-center justify-center rounded-[14px] bg-muted leading-none"
              >
                <span className="text-[12px] font-semibold text-muted-foreground">
                  {formatDate(event.start_datetime, { weekday: 'short' }, zone)}
                </span>
                <span className="font-display mt-0.5 text-[22px]">
                  {formatDate(event.start_datetime, { day: 'numeric' }, zone)}
                </span>
              </div>
              <div className="min-w-0">
                <p className="leading-snug font-semibold">{event.title}</p>
                <p className="text-sm text-muted-foreground">
                  {[
                    event.league,
                    formatDateTime(event.start_datetime, zone),
                    event.venue_name,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {scope === 'admin' && (
                  <p className="text-sm">
                    <span className="text-muted-foreground">Paid to </span>
                    <span className="font-semibold">
                      {event.payee || NO_PAYEE}
                    </span>
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-[0_0_8.5rem] gap-1.5">
              <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              {event.is_free && <StatusBadge tone="neutral">Free</StatusBadge>}
            </div>
            <div className="min-w-40 flex-[1_1_11rem]">
              {event.status === 'approved' ? (
                <SoldBar sold={event.tickets_sold} capacity={event.capacity} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  On sale once it’s approved
                </p>
              )}
            </div>
            <p className="flex-[0_0_5.5rem] text-sm text-muted-foreground">
              {relativeDay(event.start_datetime, zone)}
            </p>
            <div className="flex flex-[0_0_9.5rem] gap-4">
              <Link to={salesPath(scope, event.id)} className="link-block">
                Sales
              </Link>
              {event.status === 'approved' &&
                doorIsOpen(event.door_opens_at) && (
                  <Link to={doorPath(scope, event.id)} className="link-block">
                    Door check
                  </Link>
                )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
