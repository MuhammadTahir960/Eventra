import { toCents } from '@/lib/money'
import type { EventItem } from '@/features/events/types'
import { bySeatOrder } from '@/features/seating/map/core'
import type { Ticket } from './api'

export interface Order {
  booking: string
  eventId: string
  title: string
  event: EventItem | undefined
  tickets: Ticket[]
}

// Tickets arrive flat; people think in orders: one event, several seats
export function groupByOrder(
  tickets: Ticket[],
  events: Map<string, EventItem>,
): Order[] {
  const orders = new Map<string, Order>()
  for (const ticket of tickets) {
    const order = orders.get(ticket.booking) ?? {
      booking: ticket.booking,
      eventId: ticket.event_id,
      title: ticket.event_title,
      event: events.get(ticket.event_id),
      tickets: [],
    }
    order.tickets.push(ticket)
    orders.set(ticket.booking, order)
  }
  for (const order of orders.values()) {
    order.tickets.sort(bySeatOrder)
  }
  return [...orders.values()]
}

// Every ticket cancelled: the order was refunded (event cancelled, or the
// buyer took a refund for a postponed event)
export function isRefunded(order: Order): boolean {
  return order.tickets.every((ticket) => ticket.status === 'cancelled')
}

export function isFree(order: Order): boolean {
  return order.tickets.every((ticket) => toCents(ticket.price) === 0)
}
