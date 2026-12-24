import { SentBackNotice } from '@/features/events/components/SentBackNotice'
import { BackLink } from '@/components/BackLink'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import { Calendar03Icon, Location01Icon } from '@hugeicons/core-free-icons'
import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Notice } from '@/components/Notice'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { StatusBadge } from '@/components/StatusBadge'
import { ButtonLink } from '@/components/ui/button-link'
import { useAuth } from '@/features/auth/auth-store'
import { isNotFound } from '@/lib/api-client'
import { DATE_TIME_SHORT, TIME_OF_DAY } from '@/lib/constants'
import { countryName, formatDate, toLocalInput } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import { toCents } from '@/lib/money'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'
import { BuyCard } from '../components/BuyCard'
import { EventCard } from '../components/EventCard'
import { EventMedia } from '../components/EventMedia'
import { EventNotFound } from '../components/EventNotFound'
import { PostponedFrom } from '../components/PostponedFrom'
import { DEFAULT_FILTERS } from '../constants'
import { useEvent, useEvents, useTicketTiers } from '../hooks'
import { eventPhoto } from '../photo'
import { startingPrice } from '../prices'
import { EVENT_STATUS, bookingBlocker } from '../status'
import type { EventItem } from '../types'

const SECTION_TITLE = 'font-display text-[28px] leading-tight lg:text-[32px]'

// Titles run to 100 characters; longer ones step down to stay off the picture
const LONG_TITLE = 40

const FULL_DATE: Intl.DateTimeFormatOptions = {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
}

function Fact({
  icon,
  title,
  children,
}: {
  icon: IconSvgElement
  title: ReactNode
  children: ReactNode
}) {
  return (
    <li className="flex gap-3.5">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted text-flame-text">
        <HugeiconsIcon icon={icon} size={20} aria-hidden />
      </span>
      <div className="min-w-0 text-[15px] text-muted-foreground">
        <p className="text-[17px] leading-snug font-semibold text-foreground">
          {title}
        </p>
        {children}
      </div>
    </li>
  )
}

// "1:00 PM to 3:30 PM GMT"; the end's day too when it isn't the same one
function Times({ event }: { event: EventItem }) {
  const { start_datetime: start, end_datetime: end, time_zone: zone } = event
  const day = (iso: string) => toLocalInput(iso, zone).slice(0, 10)
  const endFormat = day(start) === day(end) ? TIME_OF_DAY : DATE_TIME_SHORT
  return (
    <p className="tabular">
      <time dateTime={start}>{formatDate(start, TIME_OF_DAY, zone)}</time> to{' '}
      <time dateTime={end}>
        {formatDate(end, { ...endFormat, timeZoneName: 'short' }, zone)}
      </time>
    </p>
  )
}

export function EventDetailPage() {
  const { id } = useParams()
  const event = useEvent(id)
  const { user } = useAuth()
  usePageTitle(event.data?.title)
  const tiers = useTicketTiers(id)
  const upcoming = useEvents(
    {
      ...DEFAULT_FILTERS,
      type: event.data?.event_type ?? DEFAULT_FILTERS.type,
    },
    { enabled: event.data !== undefined },
  )

  // Malformed ids never reach the API; the query is disabled for them
  if (!isUuid(id) || isNotFound(event.error)) return <EventNotFound />

  if (failedToLoad(event)) {
    return (
      <div className="gutter mx-auto max-w-xl pt-16">
        <LoadError query={event} fallback="This event could not be loaded." />
      </div>
    )
  }

  if (event.isPending) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading event"
        className="gutter mx-auto max-w-[1264px] pt-16"
      >
        <div className="h-70 animate-pulse rounded-[28px] bg-muted lg:h-135 lg:rounded-[36px]" />
        <div className="mt-8 h-12 w-2/3 animate-pulse rounded bg-muted" />
      </div>
    )
  }

  const item = event.data
  const { venue, category, league, home_team: home, away_team: away } = item
  // A match titled "Riverside FC vs Northgate United" already says who plays
  const showTeams =
    item.event_type === 'sports_match' &&
    home &&
    away &&
    !(item.title.includes(home.name) && item.title.includes(away.name))
  const status = EVENT_STATUS[item.status]
  const blocker = bookingBlocker(item) ?? (item.sold_out ? 'sold_out' : null)
  const from = startingPrice(item)
  const hasPhoto = Boolean(eventPhoto(item))
  const seatsLink = `/events/${item.id}/seats`
  const allFree = tiers.data?.every((tier) => toCents(tier.price) === 0)
  const address =
    venue && `${venue.address}, ${venue.city}, ${countryName(venue.country)}`
  // The soonest ones, this event's own category first
  const others = (upcoming.data?.results ?? []).filter(
    // Until its own list arrives, a match can be handed the other events' one
    (other) => other.id !== item.id && other.event_type === item.event_type,
  )
  const sameCategory = (other: EventItem) => other.category?.id === category?.id
  const more = [
    ...others.filter(sameCategory),
    ...others.filter((other) => !sameCategory(other)),
  ].slice(0, 3)
  const [allLink, allLabel] =
    item.event_type === 'sports_match'
      ? ['/sports', 'All matches']
      : ['/events', 'All events']
  // Buyers only reach a pending event after an organizer edit sends it back to review
  const underReview =
    item.status === 'pending_approval' &&
    user?.role !== 'admin' &&
    user?.id !== item.organizer

  return (
    <article>
      <div className="gutter mx-auto max-w-[1264px] pt-4">
        <BackLink to={allLink}>{allLabel}</BackLink>

        {/* A plain cover needs less room than a photo, with its mark clear of the title */}
        <div
          className={cn(
            'relative lg:flex lg:items-end lg:p-5',
            hasPhoto ? 'lg:min-h-135' : 'lg:min-h-112',
          )}
        >
          <EventMedia
            event={item}
            eager
            className="h-70 w-full rounded-[28px] lg:absolute lg:inset-0 lg:h-full lg:place-items-start lg:rounded-[36px] lg:*:m-6"
          />
          {/* The space on its right is the buy card's */}
          <header className="relative mx-3 -mt-13 flex flex-col gap-1.5 rounded-3xl border border-border bg-card p-5 lg:mx-0 lg:mt-0 lg:w-[calc(100%-388px)] lg:border-white/55 lg:bg-sand/90 lg:p-7 lg:backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
              {(category || league) && (
                <p>
                  {[category?.name, league?.name].filter(Boolean).join(', ')}
                </p>
              )}
              {item.status !== 'approved' && (
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              )}
            </div>
            <h1
              className={cn(
                'font-display wrap-anywhere text-balance',
                item.title.length > LONG_TITLE
                  ? 'text-[clamp(1.75rem,3.2vw,2.75rem)] leading-[1.05]'
                  : 'text-[clamp(2.25rem,4.8vw,4.25rem)] leading-none',
              )}
            >
              {item.title}
            </h1>
            {showTeams && (
              <p className="text-lg">
                {home.name} <span className="text-muted-foreground">v</span>{' '}
                {away.name}
              </p>
            )}
          </header>
        </div>

        <div className="grid gap-x-16 gap-y-8 pt-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-y-9 lg:pt-11 lg:pr-5">
          <div className="flex min-w-0 flex-col gap-7">
            <ul className="grid gap-5 sm:grid-cols-2 sm:gap-7">
              <Fact
                icon={Calendar03Icon}
                title={formatDate(
                  item.start_datetime,
                  FULL_DATE,
                  item.time_zone,
                )}
              >
                <Times event={item} />
                {item.postponed_from && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <PostponedFrom event={item} />
                  </div>
                )}
              </Fact>
              {venue && (
                <Fact icon={Location01Icon} title={venue.name}>
                  <p>{address}</p>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${address}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="link-block -mb-3"
                  >
                    Open in maps
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </Fact>
              )}
            </ul>

            <SentBackNotice event={item} />

            {underReview && (
              <Notice>
                <strong className="font-semibold">Changes under review.</strong>{' '}
                The organizer updated this event and we’re checking the changes.
                Your tickets are still valid. If the event is cancelled, you’re
                refunded in full.
              </Notice>
            )}
          </div>

          {/* Beside the rest on wide screens, overlapping the picture above */}
          <div className="relative z-10 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:-mt-[274px]">
            <BuyCard
              event={item}
              tiers={tiers}
              blocker={blocker}
              seatsLink={seatsLink}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-9 *:border-t *:border-border *:pt-9">
            {item.description && (
              <section>
                <h2 className={SECTION_TITLE}>About this event</h2>
                {/* React escapes this text, so organizer-written descriptions can't inject HTML */}
                <p className="mt-3.5 max-w-[65ch] leading-relaxed wrap-anywhere whitespace-pre-line lg:text-[17px]">
                  {item.description}
                </p>
              </section>
            )}

            {!blocker && (
              <section>
                <h2 className={SECTION_TITLE}>
                  {allFree ? 'Returns' : 'Refunds'}
                </h2>
                <p className="mt-4 max-w-[60ch]">
                  {allFree
                    ? 'You can return free tickets until the event starts.'
                    : 'Refunded in full if the event is cancelled. If it’s postponed, you can request a refund until 24 hours before the new start.'}
                </p>
              </section>
            )}
          </div>
        </div>

        {more.length > 0 && (
          <section aria-labelledby="more" className="pt-14 lg:pt-22">
            <div className="flex items-end justify-between gap-4">
              <h2 id="more" className={SECTION_TITLE}>
                More <span className="font-turn">coming up</span>
              </h2>
              <Link to={allLink} className="link-block -my-2 shrink-0">
                {allLabel} →
              </Link>
            </div>
            {/* Swipes on phones */}
            <ul className="-mx-4 mt-5 flex gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] *:w-64 *:shrink-0 md:mx-0 md:grid md:grid-cols-3 md:gap-6 md:overflow-visible md:px-0 md:*:w-auto">
              {more.map((event) => (
                <li key={event.id}>
                  <EventCard event={event} heading="h3" />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {/* Phones: the buy action stays in reach at the bottom of the screen,
          and rests above the footer at the end of the page */}
      {!blocker && (
        <div className="gutter sticky bottom-0 z-20 mt-10 flex items-center justify-between gap-4 border-t border-border bg-card/95 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
          <p className="text-sm">
            {from && (
              <>
                <span className="text-muted-foreground">{from.prefix}</span>
                <span className="tabular font-semibold">{from.price}</span>
              </>
            )}
          </p>
          <ButtonLink size="lg" to={seatsLink}>
            Choose seats
          </ButtonLink>
        </div>
      )}
    </article>
  )
}
