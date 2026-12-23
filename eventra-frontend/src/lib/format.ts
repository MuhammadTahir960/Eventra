import {
  DATE_DAY,
  DAY_MS,
  DATE_TIME_LONG,
  HOUR_MS,
  MINUTE_MS,
  DATE_TIME_SHORT,
  WALL_CLOCK_PARTS,
} from './constants'
import { toCents } from './money'

// Building an Intl formatter is slow, so each one is made once
const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>()

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat>(
  key: string,
  make: () => T,
): T {
  let formatter = formatters.get(key) as T | undefined
  if (!formatter) {
    formatter = make()
    formatters.set(key, formatter)
  }
  return formatter
}

// Prices are decimal strings ("45.00") in the event's currency ("pkr"), which
// the API sends next to them
export function formatMoney(
  value: string | number,
  currency: string | null | undefined,
): string {
  const amount = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(amount)) return '—'
  if (!currency) return amount.toFixed(2)
  const code = currency.toUpperCase()
  const formatter = cached(
    code,
    () =>
      new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
        // Prices always carry cents, like the API's (Intl drops them for some currencies)
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
  )
  return formatter.format(amount)
}

// A ticket tier's price as buyers read it: "Free" when it costs nothing
export function formatPrice(
  value: string,
  currency: string | null | undefined,
): string {
  return toCents(value) === 0 ? 'Free' : formatMoney(value, currency)
}

// Event times pass the venue's `timeZone`, so everyone sees the time at the
// venue. Without one (sign-up dates, payouts) it is the viewer's own zone.
export function formatDate(
  iso: string,
  options: Intl.DateTimeFormatOptions,
  timeZone?: string,
): string {
  const formatter = cached(
    JSON.stringify([options, timeZone]),
    () => new Intl.DateTimeFormat(undefined, { ...options, timeZone }),
  )
  return formatter.format(new Date(iso))
}

// "Sat, Mar 14"
export function formatDay(iso: string, timeZone?: string): string {
  return formatDate(iso, DATE_DAY, timeZone)
}

// "75%" of `whole`; a dash when there is nothing to divide by
export function formatPercent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part * 100) / whole)}%` : '—'
}

// "Sat, Mar 14, 7:30 PM"
export function formatDateTime(iso: string, timeZone?: string): string {
  return formatDate(iso, DATE_TIME_SHORT, timeZone)
}

// A form's wall-clock "2026-12-25T13:00" shown as typed, with no zone
export function formatAsTyped(value: string): string {
  return value ? formatDateTime(new Date(value).toISOString()) : '—'
}

// "Sat, Mar 14, 7:30 PM GMT": short, but says which zone
export function formatDateTimeZoned(iso: string, timeZone: string): string {
  return formatDate(
    iso,
    { ...DATE_TIME_SHORT, timeZoneName: 'short' },
    timeZone,
  )
}

// Same, with the year and time zone name, for detail pages
export function formatDateTimeLong(iso: string, timeZone?: string): string {
  return formatDate(iso, DATE_TIME_LONG, timeZone)
}

// A moment as the venue's wall-clock time, "2026-11-01T18:30": the value of an
// <input type="datetime-local"> and what the API takes for event times
export function toLocalInput(iso: string, timeZone: string): string {
  const parts: Record<string, string> = {}
  const formatter = cached(
    `wall-clock ${timeZone}`,
    () => new Intl.DateTimeFormat('en-US', { ...WALL_CLOCK_PARTS, timeZone }),
  )
  for (const part of formatter.formatToParts(new Date(iso)))
    parts[part.type] = part.value
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

// "Today", "Tomorrow" or "In 5 days", in calendar days at the venue
export function relativeDay(iso: string, timeZone: string): string {
  const day = (when: string) =>
    Date.parse(toLocalInput(when, timeZone).slice(0, 10))
  const days = Math.round((day(iso) - day(new Date().toISOString())) / DAY_MS)
  const text = relativeDays.format(Math.max(0, days), 'day')
  return text[0].toUpperCase() + text.slice(1)
}

const relativeDays = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

// How long something has waited: "40 min", "2 hours", "3 days"
export function waitedFor(iso: string): string {
  const waited = Math.max(0, Date.now() - Date.parse(iso))
  if (waited < HOUR_MS)
    return `${Math.max(1, Math.floor(waited / MINUTE_MS))} min`
  if (waited < DAY_MS) return plural(Math.floor(waited / HOUR_MS), 'hour')
  return plural(Math.floor(waited / DAY_MS), 'day')
}

// The time at the venue right now, as a Date that compares with
// `new Date(<datetime-local value>)`
export function nowAt(timeZone: string): Date {
  return new Date(toLocalInput(new Date().toISOString(), timeZone))
}

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' })

// The API sends ISO country codes ("PK"); names are never stored
export function countryName(code: string): string {
  return countryNames.of(code) ?? code
}

// "1 ticket", "5 tickets"
export const plural = (count: number, word: string, words = `${word}s`) =>
  `${count.toLocaleString()} ${count === 1 ? word : words}`
