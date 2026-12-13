import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { compareNatural } from '../map/core'
import { seatLabel } from '../seat-state'
import type { EventSeat } from '../types'

// The keyboard and screen-reader way to pick seats: a section, then its
// rows as lists of seat buttons. The map is the same choice drawn.
export function SeatList({
  seats,
  selected,
  onToggle,
  disabled,
}: {
  seats: EventSeat[]
  selected: ReadonlySet<string>
  onToggle: (seat: EventSeat) => void
  disabled?: boolean
}) {
  const sections = useMemo(
    () => [...new Set(seats.map((s) => s.section))].sort(compareNatural),
    [seats],
  )
  const [section, setSection] = useState('')
  const current = sections.includes(section) ? section : (sections[0] ?? '')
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
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
        Section
        <select
          value={current}
          onChange={(e) => setSection(e.target.value)}
          className="h-11 rounded-xl border border-input bg-card px-3 text-base font-normal"
        >
          {sections.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      {rows.map(([label, list]) => (
        <fieldset key={label} className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-semibold">
            {label ? `Row ${label}` : 'Seats'}
          </legend>
          <ul className="flex flex-wrap gap-1.5">
            {list.map((seat) => {
              const mine = selected.has(seat.id)
              const open = seat.status === 'available'
              return (
                <li key={seat.id}>
                  <button
                    type="button"
                    aria-pressed={mine}
                    disabled={disabled || (!open && !mine)}
                    onClick={() => onToggle(seat)}
                    aria-label={`${seatLabel(seat)}, ${seat.tier_name}${open || mine ? '' : seat.status === 'closed' ? ', not on sale' : ', taken'}`}
                    className={cn(
                      'tabular size-11 rounded-full border text-sm font-semibold',
                      mine
                        ? 'border-foreground bg-flame text-ink'
                        : open
                          ? 'border-input bg-card hover:bg-muted'
                          : 'border-transparent bg-muted text-muted-foreground line-through',
                    )}
                  >
                    {seat.seat_number}
                  </button>
                </li>
              )
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  )
}
