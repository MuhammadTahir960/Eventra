import { Link } from 'react-router-dom'
import { TIME_OF_DAY } from '@/lib/constants'
import { formatDate } from '@/lib/format'
import { useEventLink } from '../hooks'
import type { EventItem } from '../types'
import { EventMedia } from './EventMedia'
import { EventPrice } from './EventPrice'
import { PostponedFrom } from './PostponedFrom'

// One event under its day on the events page. The whole row is the link, and
// it turns ink under a pointer or focus, muted text and badges included.
export function EventRow({ event }: { event: EventItem }) {
  const link = useEventLink(event.id)
  const { venue } = event
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        {...link}

        className="ink-row group grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-x-3.5 py-3.5 pr-3.5 pl-4.5 sm:grid-cols-[4.75rem_minmax(0,1fr)_9.5rem] sm:gap-x-5 xl:grid-cols-[4.75rem_minmax(0,1fr)_auto_9.5rem] sm:p-3 sm:pl-6"
      >
        <time
          dateTime={event.start_datetime}
          className="tabular text-sm font-semibold text-flame-text sm:row-span-2 xl:row-span-1 group-hover:text-flame group-focus-visible:text-flame sm:text-[15px] sm:text-inherit sm:group-hover:text-inherit sm:group-focus-visible:text-inherit"
        >
          {formatDate(event.start_datetime, TIME_OF_DAY, event.time_zone)}
        </time>
        <span className="col-start-1 flex min-w-0 flex-col gap-1 sm:col-start-2 sm:self-end xl:self-center">
          <h3
            title={event.title}
            className="line-clamp-2 font-display text-xl leading-[1.1] wrap-anywhere sm:text-2xl sm:leading-[1.1]"
          >
            {event.title}
          </h3>
          {venue && (
            <span className="text-sm text-muted-foreground sm:text-[15px]">
              {venue.name}, {venue.city}
            </span>
          )}
          {event.postponed_from && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <PostponedFrom event={event} />
            </span>
          )}
        </span>
        {/* Its own column only where a long price leaves the title room */}
        <span className="col-start-1 mt-1.5 empty:hidden sm:col-start-2 sm:self-start xl:col-start-3 xl:mt-0 xl:self-center">
          <EventPrice event={event} />
        </span>
        <EventMedia
          event={event}
          className="col-start-2 row-span-3 row-start-1 h-24 w-full rounded-xl sm:col-start-3 sm:row-span-2 sm:row-start-1 xl:col-start-4 xl:row-span-1 xl:row-start-1"
        />
      </Link>
    </li>
  )
}

export function EventRowSkeleton() {
  return (
    <li
      aria-hidden
      className="flex items-center gap-5 border-b border-border p-3 pl-6 last:border-b-0"
    >
      <span className="flex flex-1 flex-col gap-2.5">
        <span className="h-6 w-3/5 animate-pulse rounded bg-muted" />
        <span className="h-4 w-2/5 animate-pulse rounded bg-muted" />
      </span>
      <span className="h-24 w-24 animate-pulse rounded-xl bg-muted sm:w-38" />
    </li>
  )
}
