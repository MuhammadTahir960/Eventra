import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowRight01Icon } from '@hugeicons/core-free-icons'
import { Link } from 'react-router-dom'
import type { Team } from '@/features/catalog/types'
import { usePrefetchEvent } from '../hooks'
import type { EventItem } from '../types'
import { ImageWithFallback } from '@/components/ImageWithFallback'
import { TIME_OF_DAY } from '@/lib/constants'
import { formatDate, formatDay } from '@/lib/format'
import { initial } from '@/lib/initial'

function TeamName({ team }: { team: Team | null }) {
  if (!team)
    return <span className="text-muted-foreground">To be confirmed</span>
  const letter = (
    <span
      aria-hidden
      className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-medium"
    >
      {initial(team.name)}
    </span>
  )
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {team.logo ? (
        <ImageWithFallback
          src={team.logo}
          alt=""
          loading="lazy"
          fallback={letter}
          className="size-6 shrink-0 object-contain"
        />
      ) : (
        letter
      )}
      <span className="truncate">{team.name}</span>
    </span>
  )
}

// One fixture as a list row: when, who, where. The whole row is the link.
export function MatchRow({
  event,
  showDay = false,
}: {
  event: EventItem
  showDay?: boolean
}) {
  const prefetch = usePrefetchEvent()
  return (
    <li>
      <Link
        to={`/events/${event.id}`}
        onPointerEnter={() => prefetch(event.id)}
        onFocus={() => prefetch(event.id)}
        className="group grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-4 border-b border-border py-4 hover:bg-card sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,14rem)_auto] sm:px-2"
      >
        <time dateTime={event.start_datetime} className="tabular text-sm">
          {showDay && (
            <span className="block text-muted-foreground">
              {formatDay(event.start_datetime, event.time_zone)}
            </span>
          )}
          <span className="font-medium">
            {formatDate(event.start_datetime, TIME_OF_DAY, event.time_zone)}
          </span>
        </time>
        <span className="flex min-w-0 flex-col gap-1.5 text-[15px] font-medium sm:flex-row sm:items-center sm:gap-3">
          <TeamName team={event.home_team} />
          <span className="hidden text-muted-foreground sm:inline">v</span>
          <TeamName team={event.away_team} />
        </span>
        <span className="hidden truncate text-sm text-muted-foreground sm:block">
          {event.venue ? `${event.venue.name}, ${event.venue.city}` : ''}
        </span>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          size={18}
          aria-hidden
          className="text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
        />
        <span className="sr-only">Tickets for {event.title}</span>
      </Link>
    </li>
  )
}
