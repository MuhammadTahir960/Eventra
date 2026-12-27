import { isUuid, pageParam, textParam } from '@/lib/ids'
import type { EventType } from './types'
import { DAY_MS } from '@/lib/constants'
import { DATE_OPTIONS, DEFAULT_FILTERS } from './constants'

// Date presets (the API takes date_from / date_to)
export type EventDates = '' | 'weekend' | 'week' | 'month'

export interface EventFilters {
  search: string
  category: string
  // ISO country code; `city` is only used together with it, because the same
  // city name exists in several countries
  country: string
  city: string
  // Never read from the address bar: matches are only listed on the sports page
  type: EventType
  dates: EventDates
  page: number
}

// The URL is user-editable, so every value is checked against an allow-list
// before it is used. Anything unrecognised falls back to the default.
export function parseFilters(params: URLSearchParams): EventFilters {
  const category = params.get('category') ?? ''
  const dates = params.get('dates') ?? ''
  const country = params.get('country') ?? ''
  const hasCountry = /^[A-Z]{2}$/.test(country)

  return {
    search: textParam(params.get('q')),
    category: isUuid(category) ? category : '',
    country: hasCountry ? country : '',
    city: hasCountry ? textParam(params.get('city')) : '',
    type: DEFAULT_FILTERS.type,
    dates: DATE_OPTIONS.find((option) => option.value === dates)?.value ?? '',
    page: pageParam(params.get('page')),
  }
}

// A place picker's value: "PK" is a whole country, "PK:Lahore" one city in it
export const placeValue = (country = '', city = '') =>
  city ? `${country}:${city}` : country

export function readPlace(value: string) {
  const [country, ...city] = value.split(':')
  return { country, city: city.join(':') }
}

// Only non-default values go in the URL, keeping shared links short
export function toSearchParams(filters: EventFilters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.search) params.set('q', filters.search)
  if (filters.category) params.set('category', filters.category)
  if (filters.country) params.set('country', filters.country)
  if (filters.country && filters.city) params.set('city', filters.city)
  if (filters.dates) params.set('dates', filters.dates)
  if (filters.page > 1) params.set('page', String(filters.page))
  return params
}

// Query for GET /events/. `now` is passed in so tests can pin it.
export function toApiQuery(filters: EventFilters, nowIso: string) {
  return {
    search: filters.search.trim(),
    category: filters.category,
    country: filters.country,
    city: filters.city,
    event_type: filters.type,
    page: filters.page,
    // The server orders the pages, soonest first
    ordering: 'start',
    status: 'approved',
    date_from: nowIso,
    date_to: presetEnd(filters.dates, new Date(nowIso)),
  }
}

// Upper bound for a date preset, in the viewer's local time. "weekend" ends
// at the start of the coming Monday, so on a Saturday or Sunday it covers
// the rest of the current weekend.
export function presetEnd(dates: EventDates, now: Date): string | undefined {
  if (dates === 'week')
    return new Date(now.getTime() + 7 * DAY_MS).toISOString()
  if (dates === 'month')
    return new Date(now.getTime() + 30 * DAY_MS).toISOString()
  if (dates === 'weekend') {
    const monday = new Date(now)
    monday.setHours(0, 0, 0, 0)
    // getDay(): Sunday 0 ... Saturday 6. Days until the next Monday (1..7).
    const daysToMonday = (8 - monday.getDay()) % 7 || 7
    monday.setDate(monday.getDate() + daysToMonday)
    return monday.toISOString()
  }
  return undefined
}

// Start of the current hour as an ISO string
export function startOfHourIso(date: Date = new Date()): string {
  const rounded = new Date(date)
  rounded.setMinutes(0, 0, 0)
  return rounded.toISOString()
}
