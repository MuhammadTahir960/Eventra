import { useMemo, useState } from 'react'
import { formatPrice } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { readSeatMap } from '../event-map'
import { compareNatural } from '../map/core'
import { seatLabel } from '../seat-state'
import type { EventSeat } from '../types'
import { QuantityStepper } from './QuantityStepper'
import { KeyDot } from './SeatMapKey'

const TILE =
  'flex h-22 w-full flex-col rounded-[18px] border px-3.5 py-2.5 text-left lg:h-28 lg:rounded-3xl lg:px-5 lg:py-4'

// The keyboard and screen-reader way to pick seats: a tile per section, then
// the chosen one's rows of seat buttons. The map is the same choice drawn.
export function SeatList({
  seats,
  map,
  currency,
  selected,
  busy,
  onToggle,
  quantityIn,
  onQuantity,
  disabled,
}: {
  seats: EventSeat[]
  map: ReturnType<typeof readSeatMap>
  currency: string | null | undefined
  selected: ReadonlySet<string>
  // Seats with a hold or release on its way
  busy: ReadonlySet<string>
  onToggle: (seat: EventSeat) => void
  quantityIn: (section: string) => number
  onQuantity: (section: string, quantity: number) => void
  disabled?: boolean
}) {
  // Seated sections first, then the standing areas
  const sections = useMemo(
    () =>
      [...map.sections].sort(
        ([a, x], [b, y]) =>
          Number(x.standing) - Number(y.standing) || compareNatural(a, b),
      ),
    [map],
  )
  const [picked, setPicked] = useState('')
  const seated = sections.filter(([, info]) => !info.standing && info.total > 0)
  const current = (seated.find(([name]) => name === picked) ?? seated[0])?.[0]
  const rows = useMemo(() => {
    const byRow = new Map<string, EventSeat[]>()
    for (const seat of seats)
      if (seat.section === current) {
        const row = byRow.get(seat.row_label)
        if (row) row.push(seat)
        else byRow.set(seat.row_label, [seat])
      }
    return [...byRow.entries()]
      .sort(([a], [b]) => compareNatural(a, b))
      .map(
        ([label, list]) =>
          [label, list.sort((a, b) => a.seat_number - b.seat_number)] as const,
      )
  }, [seats, current])

  return (
    <div className="flex h-full flex-col gap-2 overflow-y-auto overscroll-contain max-lg:p-3 lg:gap-3.5 lg:overflow-hidden">
      {/* One strip on phones; on wide screens a grid that scrolls by itself
          past two rows, so many sections never push the seats away */}
      <ul
        aria-label="Sections"
        className={cn(
          'flex shrink-0 gap-2 max-lg:-mx-3 max-lg:overflow-x-auto max-lg:px-3 lg:grid lg:max-h-68 lg:gap-3.5 lg:overflow-y-auto',
          // A standing tile also has to fit its − and + buttons
          sections.some(([, info]) => info.standing)
            ? 'lg:grid-cols-[repeat(auto-fit,minmax(16.5rem,1fr))]'
            : 'lg:grid-cols-[repeat(auto-fit,minmax(14.5rem,1fr))]',
        )}
      >
        {sections.map(([name, info]) => {
          const onSale = info.total > 0
          const active = name === current
          const heading = (
            <span
              title={name}
              className="truncate font-display text-lg leading-tight lg:text-[22px]"
            >
              {name}
            </span>
          )
          const price = (
            <span className="tabular text-sm font-semibold whitespace-nowrap">
              {formatPrice(info.price, currency)}
            </span>
          )
          const left = (
            <span className="tabular flex items-center gap-2 text-sm whitespace-nowrap">
              <KeyDot
                color={map.colorOfTier(info.tierId)}
                className={cn(active && 'border-sand')}
              />
              {onSale ? `${info.left.toLocaleString()} left` : 'Not on sale'}
            </span>
          )
          return (
            <li
              key={name}
              className={cn(
                'max-lg:shrink-0',
                info.standing ? 'max-lg:w-66' : 'max-lg:w-52',
              )}
            >
              {info.standing ? (
                <div className={cn(TILE, 'border-border bg-card')}>
                  {heading}
                  <span className="mt-auto flex items-center justify-between gap-1">
                    <span className="flex flex-col">
                      {onSale && price}
                      {left}
                    </span>
                    {onSale && (
                      <QuantityStepper
                        section={name}
                        quantity={quantityIn(name)}
                        left={info.left}
                        onChange={(quantity) => onQuantity(name, quantity)}
                        disabled={disabled}
                      />
                    )}
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  aria-pressed={active}
                  disabled={!onSale}
                  onClick={() => setPicked(name)}
                  className={cn(
                    TILE,
                    'justify-between transition-colors',
                    active
                      ? 'border-ink bg-ink text-sand'
                      : onSale
                        ? 'border-border bg-card hover:border-foreground'
                        : 'border-dashed border-input text-muted-foreground',
                  )}
                >
                  {heading}{' '}
                  <span className="flex items-center justify-between gap-2">
                    {left} {onSale && price}
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      'block h-1.5 shrink-0 overflow-hidden rounded-full',
                      active ? 'bg-sand/20' : 'bg-muted',
                    )}
                  >
                    <span
                      className={cn(
                        'block h-full rounded-full',
                        active ? 'bg-flame' : 'bg-ink',
                      )}
                      style={{
                        width: `${onSale ? (info.left / info.total) * 100 : 0}%`,
                      }}
                    />
                  </span>
                </button>
              )}
            </li>
          )
        })}
      </ul>

      {current !== undefined && (
        <section
          // A new section starts at its first row
          key={current}
          aria-label={current}
          className="rounded-[18px] border border-border bg-card px-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:rounded-3xl lg:px-5 lg:py-1"
        >
          {rows.map(([label, list]) => (
            <div
              key={label}
              role="group"
              aria-label={label ? `Row ${label}` : 'Seats'}
              className="flex items-start gap-2 border-b border-border py-3 last:border-b-0"
            >
              {label && (
                <span
                  aria-hidden
                  className="min-w-8 shrink-0 font-display text-[22px] leading-11 lg:text-[26px] lg:leading-11"
                >
                  {label}
                </span>
              )}
              <ul className="flex flex-wrap gap-1.5">
                {list.map((seat) => {
                  const mine = selected.has(seat.id)
                  // The socket can say "held" before the answer says by whom: a
                  // button switched off in between would lose keyboard focus
                  const open = seat.status === 'available' || busy.has(seat.id)
                  return (
                    <li key={seat.id}>
                      <button
                        type="button"
                        aria-pressed={mine}
                        disabled={disabled || (!open && !mine)}
                        onClick={() => onToggle(seat)}
                        aria-label={`${seatLabel(seat)}, ${seat.tier_name}${open || mine ? '' : seat.status === 'closed' ? ', not on sale' : ', taken'}`}
                        className={cn(
                          'tabular size-11 rounded-full border text-sm font-semibold transition-[scale,background-color] active:scale-95 motion-reduce:transition-none',
                          mine
                            ? 'border-2 border-foreground bg-flame text-ink'
                            : open
                              ? 'border-input bg-card enabled:hover:bg-ink enabled:hover:text-sand'
                              : 'border-transparent bg-muted text-muted-foreground line-through',
                        )}
                      >
                        {seat.seat_number}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
