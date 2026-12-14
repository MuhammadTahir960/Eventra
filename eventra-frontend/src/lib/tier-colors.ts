// Ticket-tier colours on every seat map ("muted jewel", tokens in index.css),
// one for each of the eight tiers an event can have. Handed out dearest tier
// first, so a tier keeps its colour from the organizer's wizard to the review
// card and the buyer's map. Every tier is also named in text.
export const TIER_COLORS = [
  'var(--tier-rose-wine)',
  'var(--tier-cobalt)',
  'var(--tier-jade)',
  'var(--tier-saffron)',
  'var(--tier-aubergine)',
  'var(--tier-petrol)',
  'var(--tier-olive)',
  'var(--tier-mauve)',
] as const

export const MAX_TIERS = TIER_COLORS.length

export function tierColor(rank: number): string {
  return TIER_COLORS[rank % TIER_COLORS.length]
}

// Each tier's colour rank: dearest first, ties by name
export function tierRanks<T extends { name: string; price: string }>(
  tiers: T[],
  keyOf: (tier: T) => string,
): Map<string, number> {
  const price = (tier: T) => Number(tier.price) || 0
  return new Map(
    [...tiers]
      .sort((a, b) => price(b) - price(a) || a.name.localeCompare(b.name))
      .map((tier, rank) => [keyOf(tier), rank]),
  )
}
