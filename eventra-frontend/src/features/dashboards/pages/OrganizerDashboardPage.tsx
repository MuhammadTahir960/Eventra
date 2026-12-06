import { Link } from 'react-router-dom'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { ButtonLink } from '@/components/ui/button-link'
import { errorMessage } from '@/lib/api-client'
import { formatDateTime } from '@/lib/format'
import { usePageTitle } from '@/lib/use-page-title'
import {
  useCompletedEvents,
  useOrganizerDashboard,
  type OrganizerDashboard,
} from '../api'
import type { AttentionItem } from '../components/Attention'
import { CompletedEvents } from '../components/CompletedEvents'
import { FIRST_COMPLETED } from '../constants'
import { MoneyTable } from '../components/MoneyTable'
import { UpcomingList } from '../components/UpcomingList'
import { DashboardLayout } from '../components/DashboardLayout'
import { LatestSales } from '../components/LatestSales'
import { doorIsOpen, doorPath } from '../paths'
import { readyPayoutsItem } from '../ready-payouts'

// What waits on the organizer, summed up like the admin's: one row per kind
// of task (each event is on My events), and one per event starting soon,
// since each has its own door check
function attentionItems({ attention }: OrganizerDashboard): AttentionItem[] {
  const payouts = readyPayoutsItem(attention.payouts_ready, {
    title: 'Ready to be sent',
    to: '/organizer/payouts',
    link: 'See payouts',
  })
  return [
    ...(attention.sent_back > 0
      ? [
          {
            key: 'sent-back',
            chip: `${attention.sent_back.toLocaleString()} sent back`,
            tone: 'warning' as const,
            title: 'Events an admin sent back to you',
            body: (
              <>Each has a note saying what to change. Edit and resubmit.</>
            ),
            action: (
              <ButtonLink
                to="/organizer/events"
                variant="outline"
                className="rounded-full"
              >
                Fix them
              </ButtonLink>
            ),
          },
        ]
      : []),
    ...(payouts ? [payouts] : []),
    ...attention.starting_soon.map((event) => ({
      key: `soon-${event.id}`,
      chip: 'Starting soon',
      tone: 'neutral' as const,
      title: event.title,
      body: (
        <>
          {formatDateTime(event.start_datetime, event.time_zone)}.{' '}
          <span className="tabular">
            {event.tickets_sold} of {event.capacity}
          </span>{' '}
          sold.
        </>
      ),
      action: doorIsOpen(event.door_opens_at) && (
        <ButtonLink
          to={doorPath('organizer', event.id)}
          variant="outline"
          className="rounded-full"
        >
          Open door check
        </ButtonLink>
      ),
    })),
  ]
}

function NewOrganizer() {
  return (
    <div className="flex max-w-3xl flex-col gap-5 py-6">
      <h1 className="font-display text-[clamp(2.5rem,5vw,4.5rem)] leading-[0.96]">
        Nothing on yet. <span className="font-turn">Let’s change that.</span>
      </h1>
      <p className="max-w-[34em] text-[19px]">
        You make the night. We’ll help fill the room. List your first event, and
        your sales, tickets and payouts will show up here.
      </p>
      <ol className="mt-4 grid gap-x-8 border-t border-border sm:grid-cols-3">
        {[
          [
            'Create the listing',
            'Pick a venue and give every section a ticket tier. Submit it at least 24 hours before it starts.',
          ],
          [
            'Someone at Eventra checks it',
            'An Eventra admin reviews it before it goes on sale. If something needs fixing, you get a note.',
          ],
          [
            'Sell, then get paid',
            'You keep 90% of ticket revenue, card fees included. Payouts open about 26 to 27 hours after the event ends.',
          ],
        ].map(([title, body], index) => (
          <li
            key={title}
            className="flex flex-col gap-3 border-b border-border py-6"
          >
            <span
              aria-hidden
              className="font-display flex size-9 items-center justify-center rounded-full bg-flame text-lg"
            >
              {index + 1}
            </span>
            <h2 className="text-[19px] font-semibold">{title}</h2>
            <p className="text-muted-foreground">{body}</p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        <ButtonLink
          to="/organizer/events/new"
          size="lg"
          className="rounded-full text-ink"
        >
          Create event
        </ButtonLink>
        <ButtonLink
          to="/organizer/venue-requests"
          size="lg"
          variant="outline"
          className="rounded-full"
        >
          Request a venue
        </ButtonLink>
      </div>
    </div>
  )
}

export function OrganizerDashboardPage() {
  usePageTitle('Dashboard')
  const dashboard = useOrganizerDashboard()
  useCompletedEvents('organizer', FIRST_COMPLETED)

  if (dashboard.isError) {
    return (
      <Notice tone="error">
        {errorMessage(dashboard.error, 'Your dashboard could not be loaded.')}
      </Notice>
    )
  }
  if (!dashboard.data) {
    return <LoadingBlock label="Loading your dashboard" className="h-96" />
  }

  const data = dashboard.data
  const items = attentionItems(data)
  if (
    data.tickets.sold === 0 &&
    data.upcoming.length === 0 &&
    items.length === 0 &&
    data.locations.length === 0
  ) {
    return <NewOrganizer />
  }

  return (
    <DashboardLayout
      title={
        <>
          Your events, <span className="font-turn">at a glance.</span>
        </>
      }
      attention={{ title: 'Needs your attention', items }}
      totals={{
        title: 'Money and tickets, all time',
        body: (
          <>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-3xl bg-ink px-6 py-5 text-sand">
              <p className="flex items-baseline gap-3">
                <span className="font-display tabular text-[52px] leading-none text-flame">
                  {data.tickets.sold.toLocaleString()}
                </span>
                <span className="text-[17px]">
                  <span className="font-semibold">tickets sold</span>{' '}
                  <span className="text-ink-muted">
                    · {data.tickets.free.toLocaleString()} free
                  </span>
                </span>
              </p>
              <dl className="tabular flex flex-[1_1_26rem] flex-wrap gap-y-3">
                {[['Events with sales', data.tickets.events]].map(
                  ([label, value]) => (
                    <div
                      key={label}
                      className="flex-[1_1_7rem] border-l border-ink-line pl-4"
                    >
                      <dt className="text-[13px] text-ink-muted">{label}</dt>
                      <dd className="font-display text-2xl">
                        {value.toLocaleString()}
                      </dd>
                    </div>
                  ),
                )}
                <div className="flex-[1_1_7rem] border-l border-ink-line pl-4">
                  <dt className="text-[13px] text-ink-muted">Attended</dt>
                  <dd className="font-display text-2xl">
                    {data.tickets.attended_percent === null
                      ? '—'
                      : `${data.tickets.attended_percent}%`}
                  </dd>
                </div>
              </dl>
            </div>
            {data.money.length > 0 && (
              <>
                <MoneyTable rows={data.money} scope="organizer" />
                <p className="max-w-[70ch] text-[13px] text-muted-foreground">
                  Your share is 90% of what stays after refunds, card fees
                  included. Payouts open about 26 to 27 hours after an event
                  ends, and an Eventra admin sends each one.{' '}
                  <Link to="/organizer/payouts" className="link">
                    See payouts
                  </Link>
                </p>
              </>
            )}
          </>
        ),
      }}
      side={{
        title: 'Latest sales',
        body: <LatestSales sales={data.latest_sales} />,
      }}
      dailyTickets={data.daily_tickets}
      upcoming={
        data.upcoming.length > 0
          ? {
              title: 'Coming up',
              link: { to: '/organizer/events', label: 'All my events' },
              body: <UpcomingList events={data.upcoming} scope="organizer" />,
            }
          : undefined
      }
      completed={
        <CompletedEvents scope="organizer" locations={data.locations} />
      }
    />
  )
}
