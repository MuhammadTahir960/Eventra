import { useState } from 'react'
import { DATE_DAY, DATE_DAY_MONTH } from '@/lib/constants'
import { formatDate, plural } from '@/lib/format'
import type { DailyTickets } from '../api'

// Dates arrive as "2026-11-21"; read them at noon UTC so no zone shifts the day
const asNoon = (date: string) => `${date}T12:00:00Z`
const label = (date: string, options = DATE_DAY_MONTH) =>
  formatDate(asNoon(date), options, 'UTC')

// Round steps for the value scale: at most 4 lines above zero
function scaleTop(max: number): { top: number; step: number } {
  for (const step of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
    if (max / step <= 4)
      return { top: Math.max(step, Math.ceil(max / step) * step), step }
  }
  const step = 10 ** Math.ceil(Math.log10(max / 4))
  return { top: Math.ceil(max / step) * step, step }
}

// Tickets per day, one bar each. Counts, not money, so one chart covers every
// currency. The busiest day is orange and named in words; every bar's count
// shows on hover, and "Show as a table" lists them all for the keyboard and
// screen readers. Plain HTML: the project adds no chart library.
export function TicketChart({ days }: { days: DailyTickets[] }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const total = days.reduce((sum, day) => sum + day.tickets, 0)
  const busiest = days.reduce(
    (top, day) => (day.tickets > top.tickets ? day : top),
    days[0],
  )
  const { top, step } = scaleTop(Math.max(busiest?.tickets ?? 0, 1))
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step)
  const summary =
    total === 0
      ? 'No tickets sold in the last 30 days.'
      : `${plural(total, 'ticket')}. Busiest day: ${label(busiest.date, DATE_DAY)}, with ${busiest.tickets.toLocaleString()}.`

  return (
    <figure className="flex flex-1 flex-col gap-3">
      <figcaption className="text-[15px] text-muted-foreground">
        {summary}
      </figcaption>

      {/* Room above the top line for its number and the busiest label */}
      <div aria-hidden className="flex min-h-44 flex-1 gap-2 pt-4">
        {/* Value scale */}
        <div className="relative w-6 shrink-0 text-right text-[11px] text-muted-foreground tabular">
          {ticks.map((value) => (
            <span
              key={value}
              className="absolute right-0 translate-y-1/2"
              style={{ bottom: `${(value / top) * 100}%` }}
            >
              {value}
            </span>
          ))}
        </div>
        <div className="relative flex-1 border-b border-foreground">
          {ticks.slice(1).map((value) => (
            <div
              key={value}
              className="absolute inset-x-0 border-t border-border"
              style={{ bottom: `${(value / top) * 100}%` }}
            />
          ))}
          <div
            className="absolute inset-0 flex items-end"
            onPointerLeave={() => setHovered(null)}
          >
            {days.map((day, index) => {
              const top_ = day === busiest && total > 0
              return (
                // The whole column is the hover target, not just the bar
                <div
                  key={day.date}
                  className="relative flex h-full flex-1 items-end justify-center px-px"
                  onPointerEnter={() => setHovered(index)}
                >
                  {day.tickets > 0 && (
                    <div
                      className={`w-full max-w-6 rounded-t ${top_ ? 'bg-flame' : 'bg-foreground'}`}
                      style={{ height: `${(day.tickets / top) * 100}%` }}
                    />
                  )}
                  {top_ && (
                    // Ends at the bar, or starts there near the left edge
                    <span
                      className={`absolute mb-1 whitespace-nowrap text-xs font-bold ${index < 5 ? 'left-1/2' : 'right-1/2'}`}
                      style={{ bottom: `${(day.tickets / top) * 100}%` }}
                    >
                      {day.tickets.toLocaleString()} · Busiest
                    </span>
                  )}
                  {hovered === index && (
                    <span
                      className="absolute left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-[13px] text-sand"
                      style={{
                        bottom: `calc(${(day.tickets / top) * 100}% + 1.5rem)`,
                      }}
                    >
                      {label(day.date, DATE_DAY)}
                      <br />
                      <b>{plural(day.tickets, 'ticket')}</b>
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* A tick every 7 days, and the last day by its date */}
      <div
        aria-hidden
        className="relative ml-8 h-4 text-[12px] text-muted-foreground"
      >
        {days.map((day, index) =>
          index % 7 === 0 && index < days.length - 3 ? (
            <span
              key={day.date}
              className="absolute -translate-x-1/2"
              style={{ left: `${((index + 0.5) / days.length) * 100}%` }}
            >
              {label(day.date)}
            </span>
          ) : null,
        )}
        {days.length > 0 && (
          <span className="absolute right-0">
            {label(days[days.length - 1].date)}
          </span>
        )}
      </div>

      {total > 0 && (
        <button
          type="button"
          className="link self-start text-sm"
          aria-expanded={asTable}
          onClick={() => setAsTable(!asTable)}
        >
          {asTable ? 'Hide the table' : 'Show as a table'}
        </button>
      )}
      {asTable && (
        <table className="data-table">
          <caption className="sr-only">Tickets sold per day</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col" className="num">
                Tickets
              </th>
            </tr>
          </thead>
          <tbody>
            {days
              .filter((day) => day.tickets > 0)
              .map((day) => (
                <tr key={day.date}>
                  <td>{label(day.date, DATE_DAY)}</td>
                  <td className="num">{day.tickets.toLocaleString()}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </figure>
  )
}
