import { Link } from 'react-router-dom'
import { formatDateTime, formatMoney, plural } from '@/lib/format'
import type { LatestSale } from '../api'
import { salesPath } from '../paths'

// The organizer's newest sales, laid out like the admin's recent actions
export function LatestSales({ sales }: { sales: LatestSale[] }) {
  return (
    <ol className="flex-1 panel px-5 py-1">
      {sales.map((sale) => (
        <li
          key={sale.booking_id}
          className="flex flex-wrap gap-x-4 gap-y-0.5 border-b border-border py-2.5 text-[15px] last:border-b-0"
        >
          <span className="tabular flex-[0_0_8.5rem] text-sm text-muted-foreground">
            {formatDateTime(sale.bought_at)}
          </span>
          <span className="min-w-0 flex-[1_1_12rem]">
            <Link
              to={salesPath('organizer', sale.event_id)}
              className="font-semibold underline-offset-4 hover:underline"
            >
              {sale.event_title}
            </Link>
            <span className="block text-sm text-muted-foreground">
              {plural(sale.tickets, 'ticket')} · {sale.tiers.join(', ')}
            </span>
          </span>
          <span className="tabular ml-auto font-semibold">
            {formatMoney(sale.amount, sale.currency)}
          </span>
        </li>
      ))}
      {sales.length === 0 && (
        <li className="py-3 text-sm text-muted-foreground">No sales yet.</li>
      )}
    </ol>
  )
}
