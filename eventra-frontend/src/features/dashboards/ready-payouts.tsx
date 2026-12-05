import { Link } from 'react-router-dom'
import { formatMoney, plural } from '@/lib/format'
import type { ReadyPayouts } from './api'
import type { AttentionItem } from './components/Attention'

// One "Needs action" row for every payout ready to send, summed per currency
// (never across currencies)
export function readyPayoutsItem(
  rows: ReadyPayouts,
  { title, to, link }: { title: string; to: string; link: string },
): AttentionItem | null {
  if (rows.length === 0) return null
  const count = rows.reduce((sum, row) => sum + row.payouts, 0)
  return {
    key: 'payouts',
    chip: plural(count, 'payout') + ' ready',
    tone: 'warning',
    title,
    body: rows
      .map((row) => `${formatMoney(row.amount, row.currency)} (${row.payouts})`)
      .join(', '),
    action: (
      <Link to={to} className="link-block">
        {link}
      </Link>
    ),
  }
}
