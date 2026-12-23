import { TBC } from '../constants'
import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { ImageWithFallback } from '@/components/ImageWithFallback'
import type { Team } from '@/features/catalog/types'
import { formatDateTime } from '@/lib/format'
import { initial } from '@/lib/initial'
import { cn } from '@/lib/utils'
import { useEventLink } from '../hooks'
import type { EventItem } from '../types'
import { EventPrice } from './EventPrice'

// One side of the slant: the team's logo, larger than its half, over a soft
// tint of the logo's own colours. Without a logo, a giant first letter
function Half({ team, away = false }: { team: Team | null; away?: boolean }) {
  const letter = (
    <span className="font-display text-[max(63cqw,24rem)] leading-none">
      {initial(team?.name ?? '')}
    </span>
  )
  return (
    <span
      className={cn(
        'absolute inset-0 overflow-hidden bg-card',
        away
          ? '[clip-path:polygon(58.2%_0,100%_0,100%_100%,42.2%_100%)]'
          : '[clip-path:polygon(0_0,57.8%_0,41.8%_100%,0_100%)]',
      )}
    >
      {team?.logo && (
        <ImageWithFallback
          src={team.logo}
          alt=""
          fallback={null}
          className="absolute inset-0 size-full scale-150 object-cover opacity-25 blur-[46px] saturate-150"
        />
      )}
      <span
        className={cn(
          'clash absolute inset-0 transition-[translate,rotate] duration-350 ease-out motion-reduce:transition-none',
          away
            ? '[--from:34%] [--tilt:14deg] group-hover:-translate-x-[2%] group-hover:-rotate-2'
            : '[--from:-34%] [--tilt:-14deg] group-hover:translate-x-[2%] group-hover:rotate-2',
        )}
      >
        <span
          className={cn(
            'absolute top-[38%] grid size-[max(66cqw,25rem)] -translate-y-1/2 place-items-center',
            away
              ? 'right-[27%] translate-x-1/2'
              : 'left-[27%] -translate-x-1/2',
          )}
        >
          {team?.logo ? (
            <ImageWithFallback
              src={team.logo}
              alt=""
              fallback={letter}
              className="absolute inset-0 size-full object-contain"
            />
          ) : (
            letter
          )}
        </span>
      </span>
    </span>
  )
}

// The next match, large: the two logos crash into each other on a slant. The
// card is the link.
export function FaceOff({ event }: { event: EventItem }) {
  const link = useEventLink(event.id)
  const { venue, home_team: home, away_team: away } = event
  // On a phone the names shrink until their longest word fits its half
  const longest = Math.max(
    ...`${home?.name} ${away?.name}`.split(/[\s-]/).map((word) => word.length),
  )
  return (
    <Link
      {...link}

      className="group @container relative isolate -mx-1 flex min-h-110 flex-col justify-end overflow-hidden rounded-[1.625rem] bg-card text-ink after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-ink/15 after:ring-inset sm:mx-0 lg:min-h-140 lg:rounded-[1.75rem]"
    >
      <span aria-hidden className="shake absolute inset-0 -z-10">
        <Half team={home} />
        <Half team={away} away />
      </span>
      <span
        aria-hidden
        className="pop absolute top-[30%] left-[53.2%] grid size-13 -translate-1/2 place-items-center rounded-full bg-sand pb-1 font-turn text-[2rem] leading-none shadow-(--card-shadow) lg:size-23 lg:text-[3.5rem]"
      >
        v
      </span>
      <span className="show-late m-2 rounded-[1.2rem] bg-card/90 px-3.5 pt-3.5 pb-3 backdrop-blur-lg lg:m-3.5 lg:px-6 lg:pt-5 lg:pb-4.5">
        <h2
          style={{ '--longest': longest } as CSSProperties}
          className="flex items-end justify-between gap-3 font-display text-[clamp(0.75rem,calc(68cqw/var(--longest)),min(6.2vw,1.5rem))] leading-[1.04] text-balance wrap-anywhere *:max-w-[47%] sm:text-[clamp(1.5rem,4vw,2.875rem)] sm:leading-[1.04]"
        >
          <span>{home?.name ?? TBC}</span> <span className="sr-only">v</span>{' '}
          <span className="text-right">{away?.name ?? TBC}</span>
        </h2>
        <span className="mt-2 flex items-end justify-between gap-3 text-[13px] leading-normal sm:text-[15px]">
          <span className="min-w-0 wrap-anywhere">
            <time
              dateTime={event.start_datetime}
              className="tabular block font-semibold"
            >
              {formatDateTime(event.start_datetime, event.time_zone)}
            </time>
            {venue && `${venue.name}, ${venue.city}`}
          </span>
          <span className="max-w-[48%] shrink-0 text-right *:whitespace-normal">
            <EventPrice event={event} />
          </span>
        </span>
      </span>
    </Link>
  )
}
