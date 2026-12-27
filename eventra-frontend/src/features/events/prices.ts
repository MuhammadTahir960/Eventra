import { formatPrice } from '@/lib/format'
import { toCents } from '@/lib/money'
import type { EventItem } from './types'

// The cheapest ticket, as "Free" or "From $45.00", or "Free to $45.00" when only
// some are free. In two parts, so a page can style the amount on its own
export function startingPrice(event: EventItem) {
  const { lowest_price: lowest, highest_price: highest, currency } = event
  if (!lowest) return null
  if (toCents(lowest) > 0)
    return { prefix: 'From ', price: formatPrice(lowest, currency) }
  return highest && toCents(highest) > 0
    ? { prefix: 'Free to ', price: formatPrice(highest, currency) }
    : { prefix: '', price: 'Free' }
}
