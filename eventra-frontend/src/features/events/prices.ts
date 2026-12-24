import { formatPrice } from '@/lib/format'
import type { EventItem } from './types'

// The cheapest ticket, as "Free" or "From $45.00". In two parts, so a page can
// style the amount on its own
export function startingPrice(event: EventItem) {
  if (!event.lowest_price) return null
  const price = formatPrice(event.lowest_price, event.currency)
  return { prefix: price === 'Free' ? '' : 'From ', price }
}
