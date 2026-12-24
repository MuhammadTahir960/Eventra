import { StatusBadge } from '@/components/StatusBadge'
import { startingPrice } from '../prices'
import type { EventItem } from '../types'

// Sold out, else the cheapest ticket ("Free" or "From $45.00")
export function EventPrice({ event }: { event: EventItem }) {
  if (event.sold_out) return <StatusBadge tone="neutral">Sold out</StatusBadge>
  const from = startingPrice(event)
  if (!from) return null
  return (
    <span className="tabular text-sm font-semibold whitespace-nowrap sm:text-[15px]">
      {from.prefix}
      {from.price}
    </span>
  )
}
