import { ButtonLink } from '@/components/ui/button-link'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { formatPrice, plural } from '@/lib/format'
import { startingPrice } from '../prices'
import type { useTicketTiers } from '../hooks'
import { BLOCKER_MESSAGE, type BookingBlocker } from '../status'
import type { EventItem } from '../types'

// Prices and the way to buy. The button sits above the prices, so it stays in
// one place whether an event has one ticket type or the most it can (8).
export function BuyCard({
  event,
  tiers,
  blocker,
  seatsLink,
}: {
  event: EventItem
  tiers: ReturnType<typeof useTicketTiers>
  blocker: BookingBlocker | null
  seatsLink: string
}) {
  const from = startingPrice(event)
  return (
    <section
      aria-label="Tickets"
      className="panel overflow-y-auto overscroll-contain p-6 lg:sticky lg:top-[calc(5.5rem+var(--demo-banner))] lg:max-h-[calc(var(--app-height)-7rem)]"
    >
      {from && !blocker && (
        <p>
          {from.prefix}
          <span className="tabular font-display text-[34px] leading-none">
            {from.price}
          </span>
        </p>
      )}

      {blocker ? (
        <p className="font-semibold">{BLOCKER_MESSAGE[blocker]}</p>
      ) : (
        <>
          {/* Phones have the bar at the bottom of the screen instead */}
          <ButtonLink
            size="lg"
            className="mt-4 w-full max-lg:hidden"
            to={seatsLink}
          >
            Choose seats
          </ButtonLink>
          <p className="mt-2.5 text-sm text-muted-foreground lg:text-center">
            No booking fees. Up to{' '}
            {plural(event.max_tickets_per_buyer, 'ticket')} each.
          </p>
        </>
      )}

      <div className="mt-4 border-t border-border pt-3 text-body">
        {failedToLoad(tiers) ? (
          <LoadError query={tiers} fallback="Prices could not be loaded." />
        ) : tiers.isPending ? (
          <p className="text-muted-foreground">Loading prices…</p>
        ) : tiers.data.length === 0 ? (
          <p className="text-muted-foreground">
            Prices haven’t been published yet.
          </p>
        ) : (
          <ul>
            {tiers.data.map((tier) => (
              <li
                key={tier.id}
                className="flex items-baseline justify-between gap-4 py-1.5"
              >
                <span className="min-w-0 wrap-anywhere">{tier.name}</span>
                <span className="tabular font-semibold whitespace-nowrap">
                  {formatPrice(tier.price, event.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
