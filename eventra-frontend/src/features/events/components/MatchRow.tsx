import { TBC } from '../constants'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowRight01Icon } from '@hugeicons/core-free-icons'
import { Link } from 'react-router-dom'
import { TIME_OF_DAY } from '@/lib/constants'
import { formatDate, formatDay } from '@/lib/format'
import { useEventLink } from '../hooks'
import type { EventItem } from '../types'
import { EventPrice } from './EventPrice'
import { TeamBadge } from './TeamBadge'

const BADGE = 'size-10.5 border border-border bg-card sm:size-13'

// One fixture as a list row: when, who, where, how much. The whole row is the
// link
export function MatchRow({
  event,
  showDay = false,
}: {
  event: EventItem
  showDay?: boolean
}) {
  const link = useEventLink(event.id)
  const { home_team: home, away_team: away, venue, league } = event
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        {...link}

        className="ink-row group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4.5 py-4 lg:min-h-23 lg:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,11rem)_9.5rem_1.25rem] lg:gap-x-5 lg:px-6.5 lg:py-3.5 xl:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,16rem)_9.5rem_1.25rem]"
      >
        <time
          dateTime={event.start_datetime}
          className="tabular text-sm font-semibold text-flame-text group-hover:text-flame group-focus-visible:text-flame lg:text-[15px] lg:text-inherit lg:group-hover:text-inherit lg:group-focus-visible:text-inherit"
        >
          {showDay && (
            <span className="lg:block">
              {formatDay(event.start_datetime, event.time_zone)}
              <span className="lg:hidden">, </span>
            </span>
          )}
          {formatDate(event.start_datetime, TIME_OF_DAY, event.time_zone)}
        </time>
        <span className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1">
          <span className="flex shrink-0">
            <TeamBadge team={home} className={BADGE} />
            <TeamBadge team={away} className={`${BADGE} -ml-2`} />
          </span>
          <h3 className="min-w-0 font-display text-lg leading-[1.1] min-[360px]:text-xl min-[360px]:leading-[1.1] text-balance wrap-anywhere sm:text-2xl sm:leading-[1.1]">
            {home?.name ?? TBC} <span className="font-turn px-0.5">v</span>
            {/* Kept with the team after it when the line breaks */}
            {`\u00a0${away?.name ?? TBC}`}
          </h3>
        </span>
        <span className="col-span-2 text-sm text-muted-foreground lg:col-span-1">
          {venue && `${venue.name}, ${venue.city}`}
          {league && <span className="hidden lg:block">{league.name}</span>}
        </span>
        <span className="col-start-2 row-start-1 lg:col-start-4">
          <EventPrice event={event} />
        </span>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          size={20}
          aria-hidden
          className="hidden transition-transform group-hover:translate-x-1 group-hover:text-flame group-focus-visible:text-flame motion-reduce:transition-none lg:block"
        />
      </Link>
    </li>
  )
}
