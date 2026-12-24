import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { ButtonLink } from '@/components/ui/button-link'
import { isNotFound } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { formatDate, plural } from '@/lib/format'
import {
  EventFiltersPanel,
  EventFiltersSheet,
} from '../components/EventFiltersPanel'
import { EventRow, EventRowSkeleton } from '../components/EventRow'
import { SearchBox } from '../components/SearchBox'
import { DEFAULT_FILTERS } from '../constants'
import { groupByDay, yearIfOther } from '../days'
import { parseFilters, toSearchParams, type EventFilters } from '../filters'
import { useEventLocations, useEvents } from '../hooks'
import type { EventItem } from '../types'
import { useCategories } from '@/features/catalog/hooks'
import { usePageTitle } from '@/lib/use-page-title'

// "18" large, with "Friday / December" beside it; the year only when it isn't
// this one
function DayHeading({
  id,
  event,
  first,
}: {
  id: string
  event: EventItem
  first: boolean
}) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    formatDate(event.start_datetime, options, event.time_zone)
  return (
    <h2 id={id} className="flex items-center gap-3 text-[15px]">
      <span
        className={cn(
          'font-display text-5xl leading-none sm:text-[56px]',
          first && 'text-flame-text',
        )}
      >
        {part({ day: 'numeric' })}
      </span>{' '}
      <span className="leading-[1.35] font-medium text-muted-foreground">
        <span className="block">{part({ weekday: 'long' })}</span>{' '}
        {part({ month: 'long', ...yearIfOther(id) })}
      </span>
    </h2>
  )
}

export function EventsPage() {
  usePageTitle('Events')
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => parseFilters(params), [params])

  const events = useEvents(filters)
  const results = events.data?.results
  const categories = useCategories()
  const locations = useEventLocations()

  const days = useMemo(() => groupByDay(results ?? []), [results])

  function updateFilters(changes: Partial<EventFilters>) {
    // Any filter change goes back to page 1; paging changes keep their page
    setParams(toSearchParams({ ...filters, page: 1, ...changes }))
  }

  const hasFilters = toSearchParams({ ...filters, page: 1 }).size > 0
  const clearFilters = hasFilters && (
    <button
      type="button"
      className="link -my-3 py-3"
      onClick={() => updateFilters(DEFAULT_FILTERS)}
    >
      Clear filters
    </button>
  )
  const panel = {
    filters,
    // Only matches use the admins' Sports category, and they have their own page
    categories: (categories.data?.list ?? []).filter(
      (category) => !category.admin_only,
    ),
    locations: locations.data ?? [],
    onChange: updateFilters,
  }

  const pageOutOfRange = isNotFound(events.error) && filters.page > 1

  return (
    <div className="gutter mx-auto flex max-w-[1264px] flex-col gap-6 pt-10 sm:pt-14 lg:gap-8">
      <PageHeader
        title={
          <>
            What’s on,{' '}
            <span className="font-turn whitespace-nowrap">day by day</span>
          </>
        }
      />

      <div className="grid items-start gap-10 lg:grid-cols-[17rem_minmax(0,1fr)]">
        {/* Taller than a small laptop's window, so it scrolls on its own there */}
        <aside
          aria-label="Filters"
          className="panel sticky top-22 hidden max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain p-5.5 [scrollbar-width:thin] lg:block"
        >
          <EventFiltersPanel {...panel} />
        </aside>

        <div className="flex min-w-0 flex-col">
          <div className="flex gap-2.5">
            <SearchBox
              id="event-search"
              label="Search events"
              placeholder="Search events, venues, cities"
              value={filters.search}
              onSearch={(search) => updateFilters({ search })}
              autoFocus={params.get('focus') === 'search'}
              className="min-w-0 flex-1"
            />
            <EventFiltersSheet {...panel} count={events.data?.count} />
          </div>

          <div className="mt-4 flex min-h-6 flex-wrap items-center gap-x-4 text-[15px]">
            <p role="status" className="tabular text-muted-foreground">
              {events.data &&
                plural(events.data.count, 'event') +
                  (events.data.count > 1 ? ', soonest first' : '')}
            </p>
            {/* With nothing found, the button below does it */}
            {results?.length !== 0 && clearFilters}
          </div>

          {pageOutOfRange ? (
            <Notice className="mt-6">
              That page doesn’t exist.{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => updateFilters({ page: 1 })}
              >
                Go to the first page
              </button>
            </Notice>
          ) : failedToLoad(events) ? (
            <LoadError
              query={events}
              fallback="Events could not be loaded."
              className="mt-6"
            />
          ) : events.isPending ? (
            <ul
              aria-busy="true"
              aria-label="Loading events"
              className="panel mt-6 overflow-clip"
            >
              {Array.from({ length: 6 }, (_, index) => (
                <EventRowSkeleton key={index} />
              ))}
            </ul>
          ) : days.length === 0 ? (
            <EmptyState
              className="mt-6"
              outline="events"
              title={
                filters.search
                  ? 'No events for'
                  : hasFilters
                    ? 'No events'
                    : 'Nothing on sale'
              }
              turn={
                filters.search
                  ? `“${filters.search}”`
                  : hasFilters
                    ? 'match.'
                    : 'yet.'
              }
              body={
                hasFilters
                  ? 'Try fewer words, or clear the filters to see everything on sale.'
                  : 'Check back for new events.'
              }
              action={
                hasFilters && (
                  <>
                    <Button onClick={() => updateFilters(DEFAULT_FILTERS)}>
                      Clear filters
                    </Button>
                    {filters.search && (
                      <ButtonLink
                        variant="outline"
                        to={{
                          pathname: '/sports',
                          search: `?${toSearchParams({ ...DEFAULT_FILTERS, search: filters.search })}`,
                        }}
                      >
                        Search matches instead
                      </ButtonLink>
                    )}
                  </>
                )
              }
            />
          ) : (
            <>
              <div
                className={cn(
                  'mt-6 flex flex-col gap-9 transition-opacity',
                  events.isPlaceholderData && 'opacity-60',
                )}
              >
                {days.map(([day, items], index) => (
                  <section
                    key={day}
                    aria-labelledby={day}
                    className="flex flex-col gap-3.5"
                  >
                    <DayHeading id={day} event={items[0]} first={index === 0} />
                    <ul className="panel overflow-clip">
                      {items.map((event) => (
                        <EventRow key={event.id} event={event} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <div className="mt-10">
                <Pagination
                  page={filters.page}
                  data={events.data}
                  onPage={(page) => updateFilters({ page })}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
