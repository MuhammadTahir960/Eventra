import type { ReactNode } from 'react'
import type { MoneyRow, Scope, TicketTotals } from '../api'
import { MoneyTable } from './MoneyTable'

// Both dashboards' all-time totals: tickets sold beside a few counts, then the
// money per currency with a note on what it means
export function Totals({
  scope,
  tickets,
  counts,
  money,
  note,
}: {
  scope: Scope
  tickets: Pick<TicketTotals, 'sold' | 'free'>
  counts: ReactNode
  money: MoneyRow[]
  note: ReactNode
}) {
  return (
    <>
      <div className="flex flex-wrap items-stretch gap-x-8 gap-y-5 ink-panel rounded-3xl px-6 py-5">
        <p className="flex flex-col justify-center">
          <span className="font-display tabular text-[52px] leading-none text-flame">
            {tickets.sold.toLocaleString()}
          </span>
          <span className="text-body">
            <span className="font-semibold">tickets sold</span>{' '}
            <span className="text-ink-muted">
              · {tickets.free.toLocaleString()} free
            </span>
          </span>
        </p>
        {counts}
      </div>
      {money.length > 0 && (
        <>
          <MoneyTable rows={money} scope={scope} />
          <p className="max-w-[80ch] text-caption text-muted-foreground">
            {note}
          </p>
        </>
      )}
    </>
  )
}
