import { afterEach, describe, expect, it, vi } from 'vitest'
import { isUuid } from './ids'
import {
  countryName,
  formatDateTime,
  formatDateTimeLong,
  formatMoney,
  relativeDay,
  toLocalInput,
  waitedFor,
} from './format'

describe('formatMoney', () => {
  it("formats decimal strings from the API in the event's currency", () => {
    expect(formatMoney('45.00', 'usd')).toBe('$45.00')
    expect(formatMoney('1234.5', 'usd')).toBe('$1,234.50')
    expect(formatMoney('1500', 'pkr')).toBe('PKR\u00a01,500.00')
    expect(formatMoney('200000000', 'idr')).toBe('IDR\u00a0200,000,000.00')
  })

  it('shows a dash for values that are not numbers', () => {
    expect(formatMoney('abc', 'usd')).toBe('—')
  })

  it('shows the bare amount when the currency is unknown', () => {
    expect(formatMoney('45', null)).toBe('45.00')
  })
})

describe('event times', () => {
  // 13:30 UTC is 18:30 in Karachi (UTC+5) and 08:30 in New York (winter)
  const iso = '2027-01-10T13:30:00Z'

  it("are shown on the venue's clock, whatever the viewer's zone", () => {
    expect(formatDateTime(iso, 'Asia/Karachi')).toContain('6:30')
    expect(formatDateTime(iso, 'America/New_York')).toContain('8:30')
    expect(formatDateTimeLong(iso, 'Asia/Karachi')).toMatch(/GMT\+5|PKT/)
  })

  it("fill a datetime-local input with the venue's wall-clock time", () => {
    expect(toLocalInput(iso, 'Asia/Karachi')).toBe('2027-01-10T18:30')
    expect(toLocalInput(iso, 'America/New_York')).toBe('2027-01-10T08:30')
    // midnight is 00, not 24
    expect(toLocalInput('2027-01-10T19:00:00Z', 'Asia/Karachi')).toBe(
      '2027-01-11T00:00',
    )
  })
})

describe('countryName', () => {
  it('names an ISO country code', () => {
    expect(countryName('PK')).toBe('Pakistan')
    expect(countryName('GB')).toBe('United Kingdom')
  })
})

describe('isUuid', () => {
  it('accepts a UUID', () => {
    expect(isUuid('3f0c1a2e-8b7d-4c6e-9a10-5d2b7c9e4f11')).toBe(true)
  })

  it.each(['', 'not-a-uuid', '../etc/passwd', undefined, null])(
    'rejects %s',
    (value) => {
      expect(isUuid(value)).toBe(false)
    },
  )
})

describe('relativeDay', () => {
  afterEach(() => vi.useRealTimers())

  it('counts calendar days at the venue, not 24-hour blocks', () => {
    // 08:00 in London
    vi.useFakeTimers({ now: new Date('2026-12-04T08:00:00Z') })

    expect(relativeDay('2026-12-04T11:00:00Z', 'Europe/London')).toBe('Today')
    expect(relativeDay('2026-12-05T21:00:00Z', 'Europe/London')).toBe(
      'Tomorrow',
    )
    expect(relativeDay('2026-12-09T09:00:00Z', 'Europe/London')).toBe(
      'In 5 days',
    )
  })

  it("uses the venue's date, even when it differs from UTC", () => {
    // 22:00 UTC on the 4th is already the 5th in Karachi
    vi.useFakeTimers({ now: new Date('2026-12-04T22:00:00Z') })

    expect(relativeDay('2026-12-04T23:00:00Z', 'Asia/Karachi')).toBe('Today')
  })
})

describe('waitedFor', () => {
  afterEach(() => vi.useRealTimers())

  it('says minutes, then hours, then days', () => {
    vi.useFakeTimers({ now: new Date('2026-12-04T12:00:00Z') })

    expect(waitedFor('2026-12-04T11:59:50Z')).toBe('1 min')
    expect(waitedFor('2026-12-04T11:20:00Z')).toBe('40 min')
    expect(waitedFor('2026-12-04T10:00:00Z')).toBe('2 hours')
    expect(waitedFor('2026-12-03T11:00:00Z')).toBe('1 day')
    expect(waitedFor('2026-12-01T12:00:00Z')).toBe('3 days')
  })
})
