import type { ReactNode } from 'react'
import { formatPrice, plural } from '@/lib/format'
import { tierColor } from '@/lib/tier-colors'
import { cn } from '@/lib/utils'
import { SEAT_STATE_COLORS } from '../map/look'

const DOT = 'inline-block size-3.5 shrink-0 rounded-full border border-border'

// The colour dot of a tier or a seat state, wherever a key or a form shows one
export function KeyDot({
  color,
  className,
}: {
  color?: string
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn(DOT, className)}
      style={color ? { background: color } : undefined}
    />
  )
}

// One line of a key: a dot and its words. `className` styles the dot
export function KeyItem({
  color,
  className,
  ring = false,
  hollow = false,
  children,
}: {
  color?: string
  className?: string
  ring?: boolean
  hollow?: boolean
  children: ReactNode
}) {
  return (
    <li className="flex items-center gap-1.5">
      <KeyDot
        color={color}
        className={cn(
          ring && 'border-2 border-foreground',
          hollow && 'border-dashed border-muted-foreground bg-transparent',
          className,
        )}
      />
      {children}
    </li>
  )
}

// A seat map's key: its tiers (dearest first, so each one's colour is its
// place in the list), and the seat states when the map shows them. Every
// state has a word, never colour alone.
export function SeatMapKey({
  tiers,
  currency,
  places = false,
  states = 'none',
  className,
}: {
  tiers: { id: string; name: string; price: string; places?: number }[]
  currency: string | null | undefined
  // Show each tier's place count (the event card)
  places?: boolean
  // 'live': held, sold and closed seats; 'mine': those and the buyer's own
  states?: 'none' | 'live' | 'mine'
  className?: string
}) {
  return (
    <ul
      aria-label="Key"
      className={cn(
        'm-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-caption font-semibold text-muted-foreground',
        className,
      )}
    >
      {tiers.map((tier, i) => (
        <KeyItem key={tier.id} color={tierColor(i)}>
          {tier.name} · {formatPrice(tier.price, currency)}
          {places &&
            tier.places !== undefined &&
            ` · ${plural(tier.places, 'place')}`}
        </KeyItem>
      ))}
      {states !== 'none' && (
        <>
          <KeyItem color={SEAT_STATE_COLORS.held}>On hold</KeyItem>
          <KeyItem color={SEAT_STATE_COLORS.sold}>Sold</KeyItem>
          <KeyItem hollow>Not on sale</KeyItem>
        </>
      )}
      {states === 'mine' && (
        <KeyItem color={SEAT_STATE_COLORS.mine} ring>
          Your seats
        </KeyItem>
      )}
    </ul>
  )
}
