import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadingBlock } from '@/components/LoadingBlock'
import { LoadError } from '@/components/LoadError'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { Button } from '@/components/ui/button'
import { FaceOff } from '../components/FaceOff'
import { MatchRow } from '../components/MatchRow'
import { SearchForm } from '@/components/SearchForm'
import { DEFAULT_FILTERS } from '../constants'
import { groupByDay, yearIfOther } from '../days'
import { parseFilters, toSearchParams } from '../filters'
import { useEvents } from '../hooks'
import { formatDate, plural } from '@/lib/format'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'

export function SportsPage() {
  usePageTitle('Sports')
  const [params, setParams] = useSearchParams()
  const { search, page } = parseFilters(params)

  const matches = useEvents({
    ...DEFAULT_FILTERS,
    type: 'sports_match',
    search,
    page,
  })
  const results = matches.data?.results
  // Until a new search or page arrives, the last one's matches stay on screen
  const stale = matches.isPlaceholderData
  // The API pages them soonest first: the first page leads with the next match,
  // unless someone is looking for a match of their own
  const lead =
    search || stale || matches.data?.previous ? undefined : results?.[0]
  const days = useMemo(
    () => groupByDay((results ?? []).filter((item) => item !== lead)),
    [results, lead],
  )

  const show = (next: { search?: string; page?: number }) =>
    setParams(toSearchParams({ ...DEFAULT_FILTERS, search, ...next }))

  return (
    <div className="gutter mx-auto flex max-w-[1264px] flex-col gap-6 pt-10 sm:pt-14">
      <PageHeader
        title={
          <>
            Pick your <span className="font-turn">side</span>
          </>
        }
        actions={
          <SearchForm
            large
            id="match-search"
            label="Search matches"
            placeholder="Search teams, leagues or cities"
            value={search}
            onSearch={(next) => show({ search: next })}
            className="w-full sm:w-72 md:w-84 lg:w-107"
          />
        }
      />

      {search && !matches.isError && (
        <div
          className={cn(
            'flex min-h-6 flex-wrap items-center gap-x-4 text-body',
            // The empty state below says it on screen
            results?.length === 0 && 'sr-only',
          )}
        >
          <p
            role="status"
            className="tabular min-w-0 wrap-anywhere text-muted-foreground"
          >
            {matches.data && !stale && (
              <>
                {plural(matches.data.count, 'match', 'matches')} for{' '}
                <b className="font-medium text-foreground">“{search}”</b>
              </>
            )}
          </p>
          {results?.length !== 0 && (
            <button
              type="button"
              className="link -my-3 py-3"
              onClick={() => show({ search: '' })}
            >
              Clear search
            </button>
          )}
        </div>
      )}

      {failedToLoad(matches) ? (
        <LoadError query={matches} fallback="Matches could not be loaded." />
      ) : matches.isPending || (stale && results?.length === 0) ? (
        <LoadingBlock label="Loading matches" className="flex flex-col gap-10">
          {!search && (
            <div className="h-110 animate-pulse rounded-card-lg bg-muted lg:h-140" />
          )}
          <div className="h-92 animate-pulse rounded-3xl bg-muted" />
        </LoadingBlock>
      ) : results?.length === 0 ? (
        search ? (
          <EmptyState
            outline="events"
            title="No matches for"
            turn={`“${search}”`}
            body="Try the full name of a team, league, venue or city."
            action={
              <Button variant="outline" onClick={() => show({ search: '' })}>
                See all matches
              </Button>
            }
          />
        ) : (
          <EmptyState
            outline="events"
            title="No matches"
            turn="yet."
            body="Check back for new matches."
          />
        )
      ) : (
        <div
          className={cn(
            'flex flex-col gap-10 transition-opacity',
            stale && 'opacity-60',
          )}
        >
          {lead && <FaceOff key={lead.id} event={lead} />}
          {days.map(([day, items]) => (
            <section key={day} aria-labelledby={day}>
              <h2
                id={day}
                className="pb-3 font-display text-[1.625rem] leading-tight sm:pb-4 sm:text-[2rem] sm:leading-tight"
              >
                {formatDate(
                  items[0].start_datetime,
                  { weekday: 'long' },
                  items[0].time_zone,
                )}{' '}
                <span className="font-turn">
                  {formatDate(
                    items[0].start_datetime,
                    { day: 'numeric', month: 'long', ...yearIfOther(day) },
                    items[0].time_zone,
                  )}
                </span>
              </h2>
              <ul className="panel overflow-clip">
                {items.map((item) => (
                  <MatchRow key={item.id} event={item} />
                ))}
              </ul>
            </section>
          ))}
          <Pagination
            page={page}
            data={matches.data}
            onPage={(next) => show({ page: next })}
          />
        </div>
      )}
    </div>
  )
}
