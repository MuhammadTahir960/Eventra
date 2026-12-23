import type { EventDates, EventFilters } from './filters'

export const DATE_OPTIONS: { value: EventDates; label: string }[] = [
  { value: '', label: 'Any date' },
  { value: 'weekend', label: 'This weekend' },
  { value: 'week', label: 'Next 7 days' },
  { value: 'month', label: 'Next 30 days' },
]

export const DEFAULT_FILTERS: EventFilters = {
  search: '',
  category: '',
  country: '',
  city: '',
  type: 'general',
  dates: '',
  page: 1,
}

export const TBC = 'To be confirmed'
