import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/PageHeader'
import type { DailyTickets } from '../api'
import { Attention, type AttentionItem } from './Attention'
import { TicketChart } from './TicketChart'

function Heading({
  id,
  title,
  link,
}: {
  id: string
  title: string
  link?: { to: string; label: string }
}) {
  return (
    // One height with or without a link, so headings side by side line up
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="font-display text-[22px]">
        {title}
      </h2>
      {link && (
        <Link to={link.to} className="link-block">
          {link.label}
        </Link>
      )}
    </div>
  )
}

// Both dashboards, one layout: what needs doing, the all-time totals, a
// panel beside the tickets chart, what's coming up, then completed events
export function DashboardLayout({
  title,
  attention,
  totals,
  side,
  dailyTickets,
  upcoming,
  completed,
}: {
  title: ReactNode
  attention: { title: string; items: AttentionItem[] }
  totals: { title: string; body: ReactNode }
  side: { title: string; link?: { to: string; label: string }; body: ReactNode }
  dailyTickets: DailyTickets[]
  upcoming?: {
    title: string
    link: { to: string; label: string }
    body: ReactNode
  }
  completed: ReactNode
}) {
  return (
    <div className="flex flex-col gap-10">
      <PageHeader size="md" title={title} />

      <Attention title={attention.title} items={attention.items} />

      <section aria-labelledby="totals-title" className="flex flex-col gap-3">
        <h2 id="totals-title" className="font-display text-[22px]">
          {totals.title}
        </h2>
        {totals.body}
      </section>

      <div className="flex flex-wrap items-stretch gap-4">
        <section
          aria-labelledby="side-title"
          className="flex min-w-0 flex-[3_1_32rem] flex-col gap-3"
        >
          <Heading id="side-title" title={side.title} link={side.link} />
          {side.body}
        </section>
        <section
          aria-labelledby="chart-title"
          className="flex min-w-0 flex-[2_1_22rem] flex-col gap-3"
        >
          <Heading id="chart-title" title="Tickets sold, last 30 days" />
          <div className="flex flex-1 flex-col panel px-5 py-4">
            <TicketChart days={dailyTickets} />
          </div>
        </section>
      </div>

      {upcoming && (
        <section
          aria-labelledby="upcoming-title"
          className="flex flex-col gap-1"
        >
          <Heading
            id="upcoming-title"
            title={upcoming.title}
            link={upcoming.link}
          />
          {upcoming.body}
        </section>
      )}

      {completed}
    </div>
  )
}
