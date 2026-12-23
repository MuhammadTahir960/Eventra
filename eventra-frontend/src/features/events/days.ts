import { toLocalInput } from '@/lib/format'
import type { EventItem } from './types'

// Events under the calendar day they start at their venue ("2026-12-18"),
// earliest day first. Venues in different zones can put a later start on an
// earlier day, so the days are sorted, not just split.
export function groupByDay(events: EventItem[]): [string, EventItem[]][] {
  const days = new Map<string, EventItem[]>()
  for (const event of events) {
    const day = toLocalInput(event.start_datetime, event.time_zone).slice(0, 10)
    days.set(day, [...(days.get(day) ?? []), event])
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b))
}

const THIS_YEAR = String(new Date().getFullYear())

// A day heading names the year only when it isn't this one
export const yearIfOther = (day: string): Intl.DateTimeFormatOptions =>
  day.startsWith(THIS_YEAR) ? {} : { year: 'numeric' }
