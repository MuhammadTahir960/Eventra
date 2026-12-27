import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { EmptyState } from '@/components/EmptyState'
import { EVENT_STATUS } from '@/features/events/status'
import type { EventItem, EventStatus } from '@/features/events/types'
import { plural } from '@/lib/format'
import { type EventListFilters, useEventList } from '../api'
import { listParams } from '@/lib/pagination'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Workbench } from '@/components/Workbench'
import { Pagination } from '@/components/Pagination'
import { SearchForm } from '@/components/SearchForm'
import { EventTable } from './EventTable'
import { Segmented } from '@/components/Segmented'
import { NativeSelect } from '@/components/ui/native-select'
import { pageParam, textParam } from '@/lib/ids'
import type { Scope } from '@/features/dashboards/api'
import { useSelection } from '@/lib/use-selection'
import { type ReviewHandlers } from './ReviewActions'
import { EventPanel } from './EventPanel'

type View = 'queue' | 'all'

// The first tab of each events page: what waits on the person viewing it
const QUEUE: Record<
  Scope,
  {
    statuses: EventStatus[]
    label: string
    empty: string
    emptyBody: string
    noMatch: string
    back: string
  }
> = {
  admin: {
    statuses: ['pending_approval'],
    label: 'To review',
    empty: 'waiting for review.',
    emptyBody: 'New listings and edits to events on sale appear here.',
    noMatch: 'No listing waiting for review matches your search.',
    back: 'Events',
  },
  organizer: {
    // What waits on the organizer; pending waits on an admin, so it's in All
    statuses: ['rejected'],
    label: 'Sent back',
    empty: 'sent back.',
    emptyBody:
      'If an admin asks for changes, the event shows up here with their note.',
    noMatch: 'Nothing sent back matches your search.',
    back: 'My events',
  },
}

// What the admin page lends the workbench to approve with an Undo window
export type Approval = {
  hidden: ReadonlySet<string>
  start: (event: EventItem, left: number, onUndo: () => void) => void
}

// An events page below its header: two paged tabs (the queue, first to start on top,
// and every other event, newest listed first), one
// search for both, and the selected event's card beside them. It opens on the
// queue while anything is in it. Shared by the admin's Events and My events.
export function EventsWorkbench({
  scope,
  approval,
}: {
  scope: Scope
  approval?: Approval
}) {
  const queue = QUEUE[scope]
  const others = (Object.keys(EVENT_STATUS) as EventStatus[]).filter(
    (status) => !queue.statuses.includes(status),
  )
  // Filters live in the URL so a reload, the back button or a shared link
  // keeps them. The URL is user-editable, so values go through an allow-list.
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const filters: EventListFilters = {
    status: others.includes(status as EventStatus)
      ? (status as EventStatus)
      : '',
    search: textParam(params.get('q')),
    page: pageParam(params.get('page')),
  }
  const askedView = params.get('view')
  // The card on show stays through a new page, tab or search
  function show(next: EventListFilters, nextView: View) {
    setParams(
      listParams({
        view: nextView,
        q: next.search,
        status: nextView === 'all' && next.status,
        page: next.page,
        selected,
      }),
    )
  }

  // The page in the URL belongs to the tab on show; the other tab is asked
  // for its first page only, for its count
  const queued = useEventList(scope, {
    statuses: queue.statuses,
    search: filters.search,
    page: askedView === 'all' ? 1 : filters.page,
    ordering: 'start,listed',
  })
  const loaded = queued.data?.results ?? []
  const hidden = approval?.hidden
  const waiting = hidden ? loaded.filter(({ id }) => !hidden.has(id)) : loaded
  const waitingCount =
    (queued.data?.count ?? 0) - (loaded.length - waiting.length)
  const view: View =
    askedView === 'queue' || askedView === 'all'
      ? askedView
      : queued.data && waitingCount === 0
        ? 'all'
        : 'queue'
  const all = useEventList(scope, {
    statuses: filters.status ? [filters.status] : others,
    search: filters.search,
    page: view === 'all' ? filters.page : 1,
    ordering: '-listed',
  })
  const list = view === 'queue' ? waiting : (all.data?.results ?? [])
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (e) => e.id,
  )

  // After a decision the next listing opens (the one below, else above), in
  // place, so Back on a phone returns to the list rather than to the last one
  function moveOn(decided: EventItem) {
    const ids = waiting.map(({ id }) => id)
    const at = ids.indexOf(decided.id)
    select(ids[at + 1] ?? ids[at - 1] ?? null, { replace: true })
    return Math.max(0, waitingCount - 1)
  }
  const review: ReviewHandlers | undefined = approval && {
    approve: (event) =>
      approval.start(event, moveOn(event), () =>
        select(event.id, { replace: true }),
      ),
    sentBack: (event) => {
      const left = moveOn(event)
      toast.success(`${event.title} was sent back`, {
        description:
          left > 0 ? `${plural(left, 'listing')} left to review` : '',
      })
    },
  }
  const current = view === 'queue' ? queued : all
  const loading = queued.isPending || current.isPending

  const controls = (
    <div className="flex flex-col gap-3">
      <Segmented
        look="lists"
        label="Events"
        options={[
          { value: 'queue', label: queue.label, count: waitingCount },
          { value: 'all', label: 'All events', count: all.data?.count ?? 0 },
        ]}
        current={view}
        onChange={(next) => show({ ...filters, page: 1 }, next)}
      />
      <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
        <SearchForm
          id={`${scope}-event-search`}
          label="Search events"
          placeholder="Search title or description…"
          value={filters.search}
          onSearch={(search) => show({ ...filters, search, page: 1 }, view)}
        />
        {view === 'all' && (
          <>
            <label htmlFor={`${scope}-event-status`} className="sr-only">
              Status
            </label>
            <NativeSelect
              id={`${scope}-event-status`}
              className="sm:w-52 lg:w-full"
              value={filters.status}
              onChange={(e) =>
                show(
                  {
                    ...filters,
                    status: e.target.value as EventStatus | '',
                    page: 1,
                  },
                  'all',
                )
              }
            >
              <option value="">All statuses</option>
              {others.map((status) => (
                <option key={status} value={status}>
                  {EVENT_STATUS[status].label}
                </option>
              ))}
            </NativeSelect>
          </>
        )}
      </div>
    </div>
  )

  const listBody =
    view === 'queue' ? (
      <>
        {waiting.length > 0 ? (
          <EventTable
            list={waiting}
            selected={selected}
            onSelect={select}
            review={scope}
          />
        ) : (
          <EmptyState
            outline="rows"
            title="Nothing"
            turn={queue.empty}
            body={filters.search ? queue.noMatch : queue.emptyBody}
          />
        )}
        {queued.data && (
          <Pagination
            page={filters.page}
            data={queued.data}
            onPage={(page) => show({ ...filters, page }, 'queue')}
          />
        )}
      </>
    ) : all.data && all.data.results.length > 0 ? (
      <>
        <EventTable
          list={all.data.results}
          selected={selected}
          onSelect={select}
          dimmed={all.isPlaceholderData}
        />
        <Pagination
          page={filters.page}
          data={all.data}
          onPage={(page) => show({ ...filters, page }, 'all')}
        />
      </>
    ) : scope === 'organizer' &&
      waitingCount === 0 &&
      !filters.search &&
      !filters.status ? (
      <EmptyState
        outline="rows"
        title="No events"
        turn="yet."
        body="Create your first event. An admin reviews it before it goes on sale."
      />
    ) : (
      <EmptyState
        outline="rows"
        title="No events"
        turn="match."
        body="Try another status or search."
      />
    )

  if (failedToLoad(current))
    return (
      <>
        {controls}
        <LoadError query={current} />
      </>
    )
  if (loading)
    return (
      <>
        {controls}
        <LoadingBlock label="Loading events" className="h-64" />
      </>
    )
  return (
    <Workbench
      panelKey={selected}
      label="Event"
      panelClassName="lg:w-[420px] lg:shrink-0 xl:w-[560px]"
      open={open}
      onBack={close}
      backLabel={queue.back}
      panel={
        chosen && (
          <EventPanel
            key={chosen.id}
            event={chosen}
            scope={scope}
            review={review}
          />
        )
      }
      list={
        <>
          {controls}
          {listBody}
        </>
      }
    />
  )
}
