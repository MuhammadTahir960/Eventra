import { Link } from 'react-router-dom'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { ButtonLink } from '@/components/ui/button-link'
import { RetryRefundsButton } from '@/features/admin/components/RetryRefundsButton'
import { EVENT_STATUS } from '@/features/events/status'
import { errorMessage } from '@/lib/api-client'
import { API_BASE_URL } from '@/lib/config'
import { formatDateTime, formatDay, formatMoney, plural } from '@/lib/format'
import { usePageTitle } from '@/lib/use-page-title'
import {
  useCompletedEvents,
  useAdminDashboard,
  type AdminDashboard,
} from '../api'
import type { AttentionItem } from '../components/Attention'
import { AuditList } from '../components/AuditList'
import { CompletedEvents } from '../components/CompletedEvents'
import { FIRST_COMPLETED } from '../constants'
import { MoneyTable } from '../components/MoneyTable'
import { UpcomingList } from '../components/UpcomingList'
import { DashboardLayout } from '../components/DashboardLayout'
import { readyPayoutsItem } from '../ready-payouts'

function attentionItems({ attention }: AdminDashboard): AttentionItem[] {
  const items: AttentionItem[] = []
  if (attention.in_review > 0) {
    const urgent = attention.review_urgent
    items.push({
      key: 'review',
      chip: `${attention.in_review} in review`,
      tone: 'warning',
      title: 'Listings waiting for review',
      body: (
        <>
          The oldest came in on {formatDay(attention.oldest_in_review!)}.
          {urgent.length > 0 && (
            <span className="font-semibold text-foreground">
              {' '}
              {urgent
                .map(
                  (event) =>
                    `${event.title} starts ${formatDateTime(event.start_datetime, event.time_zone)}`,
                )
                .join('; ')}
              .
            </span>
          )}
        </>
      ),
      action: (
        <ButtonLink
          to="/admin/events"
          variant="outline"
          className="rounded-full"
        >
          Review listings
        </ButtonLink>
      ),
    })
  }
  for (const group of attention.failed_refunds) {
    items.push({
      key: `refunds-${group.event_id}`,
      chip: plural(group.refunds, 'failed refund'),
      tone: 'warning',
      title: group.title,
      body: (
        <>
          Stopped after every automatic retry.{' '}
          <span className="tabular">
            {formatMoney(group.amount, group.currency)}
          </span>{' '}
          is still owed to buyers.
        </>
      ),
      action: (
        <RetryRefundsButton eventId={group.event_id} className="rounded-full" />
      ),
    })
  }
  const payouts = readyPayoutsItem(attention.payouts_ready, {
    title: 'Ready to send',
    to: '/admin/payouts',
    link: 'Open payouts',
  })
  if (payouts) items.push(payouts)
  if (attention.payment_problems > 0) {
    items.push({
      key: 'payments',
      chip: plural(attention.payment_problems, 'payment problem'),
      tone: 'neutral',
      title: 'Last 30 days',
      body: (
        <>
          Payments that couldn’t become bookings were refunded automatically. A
          sudden rise points to a bug or abuse.
        </>
      ),
      action: (
        <a
          href={`${API_BASE_URL}/django-admin/payments/refund/?reason__exact=unavailable`}
          className="link-block"
        >
          Open in Django admin
        </a>
      ),
    })
  }
  if (attention.venue_requests > 0) {
    items.push({
      key: 'venues',
      chip: plural(attention.venue_requests, 'venue request'),
      tone: 'neutral',
      title: 'Open venue requests',
      body: (
        <>The oldest came in on {formatDay(attention.oldest_venue_request!)}.</>
      ),
      action: (
        <Link to="/admin/venue-requests" className="link-block">
          Venue requests
        </Link>
      ),
    })
  }
  return items
}

function Counts({
  label,
  entries,
}: {
  label: string
  entries: [string, number][]
}) {
  return (
    <dl className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1.5 border-l border-ink-line pl-5">
      <dt className="text-[13px] text-ink-muted">{label}</dt>
      <dd className="tabular flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {entries.map(([name, count]) => (
          <span key={name}>
            <b className="font-display text-[22px]">{count.toLocaleString()}</b>{' '}
            {name}
          </span>
        ))}
      </dd>
    </dl>
  )
}

export function AdminDashboardPage() {
  usePageTitle('Dashboard')
  const dashboard = useAdminDashboard()
  useCompletedEvents('admin', FIRST_COMPLETED)

  if (dashboard.isError) {
    return (
      <Notice tone="error">
        {errorMessage(dashboard.error, 'The dashboard could not be loaded.')}
      </Notice>
    )
  }
  if (!dashboard.data) {
    return <LoadingBlock label="Loading the dashboard" className="h-96" />
  }

  const data = dashboard.data
  const items = attentionItems(data)
  const statuses = Object.entries(EVENT_STATUS).map(
    ([status, { label }]) =>
      [
        label.toLowerCase(),
        data.events_by_status[status as keyof typeof EVENT_STATUS] ?? 0,
      ] as [string, number],
  )
  const roles = data.users_by_role
  const people = (count = 0, role: string): [string, number] => [
    count === 1 ? role : `${role}s`,
    count,
  ]

  return (
    <DashboardLayout
      title={
        <>
          The platform, <span className="font-turn">at a glance.</span>
        </>
      }
      attention={{ title: 'Needs action', items }}
      totals={{
        title: 'Eventra, all time',
        body: (
          <>
            <div className="flex flex-wrap items-stretch gap-x-8 gap-y-5 rounded-3xl bg-ink px-6 py-5 text-sand">
              <p className="flex flex-col justify-center">
                <span className="font-display tabular text-[52px] leading-none text-flame">
                  {data.tickets.sold.toLocaleString()}
                </span>
                <span className="text-[15px]">
                  <span className="font-semibold">tickets sold</span>{' '}
                  <span className="text-ink-muted">
                    · {data.tickets.free.toLocaleString()} free
                  </span>
                </span>
              </p>
              <Counts label="Events" entries={statuses} />
              <Counts
                label="People"
                entries={[
                  people(roles.attendee, 'attendee'),
                  people(roles.organizer, 'organizer'),
                  people(roles.admin, 'admin'),
                  ['joined in 30 days', data.joined_recently],
                ]}
              />
            </div>
            {data.money.length > 0 && (
              <>
                <MoneyTable rows={data.money} scope="admin" />
                <p className="max-w-[80ch] text-[13px] text-muted-foreground">
                  Eventra keeps 10% of what stays after refunds on organizer and
                  Partner events, and everything from its own events that have
                  no Partner. Earned counts events with a payout and Eventra’s
                  own completed events; “to come” could still go back to buyers
                  if an event is cancelled or voided. Paid out is money sent to
                  organizers and Partners.
                </p>
              </>
            )}
          </>
        ),
      }}
      side={{
        title: 'Recent actions',
        link: { to: '/admin/audit-log', label: 'Open audit log' },
        body: <AuditList entries={data.recent_actions} compact />,
      }}
      dailyTickets={data.daily_tickets}
      upcoming={
        data.upcoming.length > 0
          ? {
              title: 'Eventra’s events coming up',
              link: { to: '/admin/events', label: 'All events' },
              body: <UpcomingList events={data.upcoming} scope="admin" />,
            }
          : undefined
      }
      completed={<CompletedEvents scope="admin" locations={data.locations} />}
    />
  )
}
