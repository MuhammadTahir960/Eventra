import { Link } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadingBlock } from '@/components/LoadingBlock'
import { LoadError } from '@/components/LoadError'
import {
  ReceiptPaper,
  ReceiptRow,
  ReceiptRule,
} from '@/components/ReceiptPaper'
import { ButtonLink } from '@/components/ui/button-link'
import { useAuth } from '@/features/auth/auth-store'
import { categoryLink, openCategories } from '@/features/catalog/category-link'
import { CategoryIcon } from '@/features/catalog/CategoryIcon'
import { useCategories } from '@/features/catalog/hooks'
import type { Category } from '@/features/catalog/types'
import {
  EventCard,
  EventCardSkeleton,
} from '@/features/events/components/EventCard'
import { EventMedia } from '@/features/events/components/EventMedia'
import { MatchRow } from '@/features/events/components/MatchRow'
import { DEFAULT_FILTERS } from '@/features/events/constants'
import { useEvents, useEventLink } from '@/features/events/hooks'
import { eventPhoto } from '@/features/events/photo'
import type { EventItem } from '@/features/events/types'
import { EVENTRA_FEE_PERCENT, ORGANIZER_SHARE_PERCENT } from '@/lib/constants'
import { formatDateTime, formatMoney } from '@/lib/format'
import { scrollProgress } from '@/lib/scroll-progress'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'
import { CategoryMosaic } from './home/CategoryMosaic'
import { EventSearch } from './home/EventSearch'
import { Questions } from './home/Questions'

const drift = scrollProgress({ from: 1, to: 0.1 })
const wipe = scrollProgress({ from: 0.95, to: 0.3, once: true })
const rise = scrollProgress({ from: 1, to: 0.55, once: true })
const slide = scrollProgress({ from: 0.98, to: 0.5, once: true })
const read = scrollProgress({ from: 0.85, to: 0.3, once: true })

const WRAP = 'gutter mx-auto w-full max-w-[1264px]'
const SECTION_TITLE = 'font-display text-[clamp(2.25rem,4vw,3rem)] leading-none'

const PROMISE = ['Be', 'there.', 'Remember', 'it.']
// The last two are the serif turn
const PROMISE_TURN = 2

// The example payout, in dollars
const EXAMPLE_SALES = 3000
const exampleCut = (percent: number) =>
  formatMoney((EXAMPLE_SALES * percent) / 100, 'usd')

const REASONS = [
  {
    title: 'Every organizer’s listing reviewed',
    body: 'An Eventra admin reviews each one before it goes on sale.',
  },
  {
    title: 'Seats you pick yourself',
    body: 'Choose on the venue’s live seat map. Your seats are held for 5 minutes.',
  },
  {
    title: 'Cancelled means refunded',
    body: 'If an event is cancelled, every ticket is refunded in full, automatically.',
  },
]

function SectionHeading({
  id,
  title,
  to,
  linkLabel,
}: {
  id: string
  title: string
  to: string
  linkLabel: string
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4">
      <h2 id={id} className={SECTION_TITLE}>
        {title}
      </h2>
      <Link to={to} className="link-block -my-2 shrink-0">
        {linkLabel} →
      </Link>
    </div>
  )
}

// Two rows that drift opposite ways as the page scrolls. On phones they swipe;
// where two rows are too narrow, they run on as one wrapping list
function CategoryRows({ categories }: { categories: Category[] }) {
  const half = Math.floor(categories.length / 2)
  return (
    <div
      ref={drift}
      className="flex flex-col gap-3 overflow-x-auto py-1 [scrollbar-width:none] md:max-xl:flex-row md:max-xl:flex-wrap md:max-xl:justify-center md:max-xl:gap-2 md:max-xl:px-12"
    >
      {[categories.slice(0, half), categories.slice(half)].map((row, index) => (
        <ul
          key={index}
          className={cn(
            'flex w-max min-w-full gap-2 px-10 md:max-xl:contents md:w-full md:flex-wrap md:justify-center md:px-4 md:max-[1439px]:gap-1.5',
            index === 0
              ? 'translate-x-[calc((0.5-var(--p,0.5))*48px)]'
              : 'translate-x-[calc((var(--p,0.5)-0.5)*48px)]',
          )}
        >
          {row.map((category) => (
            <li key={category.id}>
              <Link
                to={categoryLink(category)}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-border bg-card px-4 font-display text-base whitespace-nowrap transition-colors hover:border-sand md:h-12 md:max-[1439px]:gap-1.5 md:max-[1439px]:px-3 md:max-[1439px]:text-sm [&_svg]:text-flame"
              >
                <CategoryIcon icon={category.icon} />
                {category.name}
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  )
}

// The large card: the picture wipes open and the details sit on glass
function LeadEvent({ event }: { event: EventItem }) {
  const link = useEventLink(event.id)
  return (
    <div ref={wipe} className="col-span-2 row-span-2">
      <article className="group relative flex h-full min-h-[400px] overflow-hidden rounded-4xl [clip-path:inset(calc((1-var(--p,1))*70%)_0_0_0_round_32px)] md:min-h-[640px]">
        <EventMedia
          event={event}
          eager
          className="absolute inset-0 size-full scale-[calc(1+(1-var(--p,1))*0.35)] rounded-none"
        />
        <div className="relative m-3 mt-auto flex w-full flex-col gap-1.5 rounded-card-sm border border-white/55 bg-sand/80 p-4 backdrop-blur-lg md:m-5 md:mt-auto md:rounded-3xl md:p-5">
          <time
            dateTime={event.start_datetime}
            className="tabular text-sm font-semibold"
          >
            {formatDateTime(event.start_datetime, event.time_zone)}
          </time>
          <h3 className="line-clamp-3 font-display text-[clamp(1.6rem,3vw,2.125rem)] leading-[1.05] wrap-anywhere">
            <Link
              {...link}
              title={event.title}

              className="underline-offset-4 group-hover:underline after:absolute after:-inset-5 after:-top-[640px]"
            >
              {event.title}
            </Link>
          </h3>
          {event.venue && (
            <p className="text-body">
              {event.venue.name}, {event.venue.city}
            </p>
          )}
        </div>
      </article>
    </div>
  )
}

export function HomePage() {
  usePageTitle(undefined)
  const { user } = useAuth()
  const upcoming = useEvents(DEFAULT_FILTERS)
  const matches = useEvents({ ...DEFAULT_FILTERS, type: 'sports_match' })
  const categories = useCategories()
  // Matches, the admins' category, have their own section and page
  const browsable = openCategories(categories.data?.list)

  // The API pages them soonest first. No "featured" flag in the API: lead with
  // the soonest event that shows a photo, falling back to the soonest of all
  const events = upcoming.data?.results ?? []
  const lead = events.find((event) => eventPhoto(event)) ?? events[0]
  const next = events.filter((event) => event !== lead).slice(0, 4)
  const fixtures = (matches.data?.results ?? []).slice(0, 5)

  return (
    <div className="flex flex-col gap-16 overflow-x-clip md:gap-24">
      <section className={cn(WRAP, 'flex flex-col pt-8 md:pt-12')}>
        <h1 className="font-display text-[clamp(3.25rem,8.5vw,6.5rem)] leading-[0.94] tracking-[-0.04em]">
          Always know <span className="font-turn">what’s on.</span>
        </h1>
        <p className="mt-4 mb-6 text-[17px] md:mt-5 md:mb-8 md:text-[19px]">
          Concerts, theatre, comedy and live sport. Find your event and pick
          your own seats.
        </p>
        <CategoryMosaic />
        <EventSearch className="relative mx-3 -mt-10 md:mx-10 md:-mt-13" />
      </section>

      {browsable.length > 0 && (
        <section
          aria-labelledby="browse"
          className="ink-panel flex flex-col gap-6 py-14 md:gap-8 md:py-18"
        >
          <h2 id="browse" className={cn(WRAP, SECTION_TITLE)}>
            Browse by category
          </h2>
          <CategoryRows categories={browsable} />
        </section>
      )}

      <section
        aria-labelledby="coming-up"
        className={cn(WRAP, 'flex flex-col gap-7')}
      >
        <SectionHeading
          id="coming-up"
          title="Coming up"
          to="/events"
          linkLabel="All events"
        />
        {failedToLoad(upcoming) ? (
          <LoadError query={upcoming} fallback="Events could not be loaded." />
        ) : !upcoming.isPending && !lead ? (
          <EmptyState
            outline="events"
            title="Nothing on sale"
            turn="yet."
            body="Check back for new events."
          />
        ) : (
          <div className="grid grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">
            {lead ? (
              <>
                <LeadEvent event={lead} />
                {next.map((event, index) => (
                  <div key={event.id} ref={rise}>
                    <div
                      className={cn(
                        'opacity-[calc(0.1+0.9*var(--p,1))]',
                        index % 2
                          ? 'translate-y-[calc((1-var(--p,1))*60px)] lg:translate-y-[calc((1-var(--p,1))*190px)]'
                          : 'translate-y-[calc((1-var(--p,1))*60px)] lg:translate-y-[calc((1-var(--p,1))*110px)]',
                      )}
                    >
                      <EventCard event={event} heading="h3" />
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <>
                <LoadingBlock
                  label="Loading events"
                  className="col-span-2 row-span-2 min-h-[400px] rounded-4xl md:min-h-[640px]"
                />
                {Array.from({ length: 4 }, (_, index) => (
                  <EventCardSkeleton key={index} />
                ))}
              </>
            )}
          </div>
        )}
      </section>

      {fixtures.length > 0 && (
        <section
          aria-labelledby="fixtures"
          className={cn(WRAP, 'flex flex-col gap-7')}
        >
          <SectionHeading
            id="fixtures"
            title="Matches"
            to="/sports"
            linkLabel="All matches"
          />
          <ul
            ref={slide}
            className="panel overflow-clip *:translate-x-[calc((1-var(--p,1))*160px)] *:opacity-[calc(0.1+0.9*var(--p,1))] *:even:translate-x-[calc((var(--p,1)-1)*160px)]"
          >
            {fixtures.map((event) => (
              <MatchRow key={event.id} event={event} showDay />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="promise">
        <div className="bg-flame py-14 md:py-20">
          <h2
            id="promise"
            ref={read}
            className={cn(
              WRAP,
              'font-display text-[clamp(3.1rem,7vw,5.75rem)] leading-[0.98] tracking-[-0.04em]',
            )}
          >
            <span className="block max-w-[10em] text-balance">
              {PROMISE.map((word, index) => (
                <span
                  key={word}
                  className={cn(index >= PROMISE_TURN && 'font-turn')}
                  style={{
                    opacity: `max(0.14, min(1, calc(var(--p, 1) * ${PROMISE.length} - ${index})))`,
                  }}
                >
                  {word}{' '}
                </span>
              ))}
            </span>
          </h2>
        </div>
        <ul
          className={cn(
            WRAP,
            'mt-12 grid gap-8 md:mt-16 md:grid-cols-3 md:gap-10',
          )}
        >
          {REASONS.map((reason) => (
            <li key={reason.title} className="border-t-2 border-ink pt-5">
              <h3 className="text-title leading-tight font-semibold">
                {reason.title}
              </h3>
              <p className="mt-2.5">{reason.body}</p>
            </li>
          ))}
        </ul>
      </section>

      {!user && (
        <section
          aria-labelledby="organizers"
          className={cn(WRAP, 'pt-4 pb-16 md:py-7')}
        >
          <div className="ink-panel grid items-center gap-10 rounded-card-lg px-6 py-10 md:grid-cols-[1.2fr_1fr] md:gap-18 md:rounded-[36px] md:px-16 md:py-11">
            <div className="flex flex-col items-start gap-5">
              {/* The header and footer link here: the margin shows the whole block */}
              <h2 id="organizers" className={cn(SECTION_TITLE, 'scroll-mt-28')}>
                {EVENTRA_FEE_PERCENT}% of ticket revenue.{' '}
                <span className="font-turn">Nothing else.</span>
              </h2>
              <p className="max-w-[32em]">
                List your event on the venue’s own seat map, set your prices,
                and track sales and payouts. Accounts are free.
              </p>
              <ButtonLink size="lg" to="/register?role=organizer">
                Start organizing
              </ButtonLink>
            </div>
            {/* Longer than the block, so it hangs over its edges */}
            <div className="-mb-22 w-full max-w-[400px] justify-self-center drop-shadow-[0_12px_22px_rgb(60_40_20/0.22)] md:-my-32 md:justify-self-end">
              <ReceiptPaper className="px-5 py-12 text-sm md:px-8 md:pt-20 md:pb-24">
                <p className="text-center font-semibold">Example payout</p>
                <ReceiptRule className="my-6" />
                <ReceiptRow label="Ticket sales" value={exampleCut(100)} />
                <ReceiptRow
                  label={`Eventra’s fee, ${EVENTRA_FEE_PERCENT}%`}
                  value={`−${exampleCut(EVENTRA_FEE_PERCENT)}`}
                />
                <ReceiptRule className="my-6" />
                <p className="flex items-baseline justify-between gap-4 font-semibold">
                  You receive
                  <span className="font-display text-[34px] leading-none text-flame-text md:text-[44px]">
                    {exampleCut(ORGANIZER_SHARE_PERCENT)}
                  </span>
                </p>
              </ReceiptPaper>
            </div>
          </div>
        </section>
      )}

      <section
        aria-labelledby="questions"
        className={cn(WRAP, 'flex flex-col gap-10')}
      >
        <Questions />
      </section>
    </div>
  )
}
