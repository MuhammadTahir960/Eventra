import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadingBlock } from '@/components/LoadingBlock'
import { LoadError } from '@/components/LoadError'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { Segmented } from '@/components/Segmented'
import { ButtonLink } from '@/components/ui/button-link'
import { pageParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { usePageTitle } from '@/lib/use-page-title'
import { useEventsById, useMyTickets } from '../api'
import { BlankTicket } from '../components/BlankTicket'
import { OrderCard } from '../components/OrderCard'
import { groupByOrder, isRefunded } from '../orders'

type Tab = 'upcoming' | 'past'

// As many as fit side by side with one open; the rest are rows below
const SPINES = 6

export function MyTicketsPage() {
  usePageTitle('My tickets')
  // The tab is in the URL (?tab=past) so back and reload keep it
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'past' ? 'past' : 'upcoming'
  const page = pageParam(params.get('page'))
  function show(nextTab: Tab, nextPage: number) {
    setOpened(undefined)
    setParams(listParams({ tab: nextTab === 'past' && 'past', page: nextPage }))
  }
  // The order the buyer opened; until then the first one is open
  const [opened, setOpened] = useState<string>()
  const tickets = useMyTickets(tab, page)
  const results = useMemo(() => tickets.data?.results ?? [], [tickets.data])
  const eventIds = useMemo(
    () => [...new Set(results.map((t) => t.event_id))],
    [results],
  )
  const events = useEventsById(eventIds)

  // The server splits the tabs and orders them; grouping keeps that order
  const shown = useMemo(
    () => groupByOrder(results, events.byId),
    [results, events.byId],
  )
  const current = shown.find((order) => order.booking === opened) ?? shown[0]

  const list = (from: number, to?: number) =>
    shown
      .slice(from, to)
      .map((order, index) => (
        <OrderCard
          key={order.booking}
          order={order}
          spine={from === 0 ? index : undefined}
          upcoming={tab === 'upcoming'}
          open={order === current}
          focus={order.booking === opened}
          onOpen={() => setOpened(order.booking)}
        />
      ))

  return (
    <div className="gutter mx-auto flex max-w-[1264px] flex-col gap-5 pt-6 lg:gap-8 lg:pt-9">
      <PageHeader
        title={
          <>
            My <span className="font-turn">tickets</span>
          </>
        }
        className="flex-row flex-wrap items-center justify-between sm:items-center"
        actions={
          <Segmented
            label="Show tickets"
            options={[
              { value: 'upcoming', label: 'Upcoming' },
              { value: 'past', label: 'Past' },
            ]}
            current={tab}
            onChange={(next) => show(next, 1)}
          />
        }
      />

      {failedToLoad(tickets) ? (
        <LoadError query={tickets} />
      ) : tickets.isPending || (eventIds.length > 0 && events.isPending) ? (
        <LoadingBlock
          label="Loading tickets"
          className="h-160 rounded-card lg:rounded-card-lg"
        />
      ) : shown.length === 0 ? (
        <BlankTicket
          title={tab === 'upcoming' ? 'Nothing booked' : 'No past'}
          turn={tab === 'upcoming' ? 'yet.' : 'tickets.'}
          body={
            tab === 'upcoming'
              ? 'Your tickets will appear here after you book.'
              : undefined
          }
          action={
            tab === 'upcoming' && (
              <ButtonLink to="/events">Browse events</ButtonLink>
            )
          }
        />
      ) : (
        <>
          {/* Not over a shelf of cancelled events and returned tickets alone */}
          {tab === 'past' &&
            shown.some(
              (order) =>
                order.event?.status !== 'cancelled' && !isRefunded(order),
            ) && (
              <h2 className="font-display text-[30px] leading-[1.05] sm:text-4xl sm:leading-[1.05]">
                Some days <span className="font-turn">stay with you.</span>
              </h2>
            )}
          <ul className="group/shelf flex flex-col gap-2 lg:h-160 lg:flex-row lg:gap-2.5">
            {list(0, SPINES)}
          </ul>
          {shown.length > SPINES && (
            <section>
              <h2 className="mb-3 font-display text-[26px] lg:text-[30px]">
                {tab === 'upcoming' ? 'Later' : 'Earlier'}
              </h2>
              <ul className="flex flex-col gap-2">{list(SPINES)}</ul>
            </section>
          )}
        </>
      )}
      {tickets.data && (
        <Pagination
          page={page}
          data={tickets.data}
          onPage={(next) => show(tab, next)}
        />
      )}
    </div>
  )
}
