import { expect, it } from 'vitest'
import { eventItem } from '@/test/render-page'
import { groupByDay } from './days'
import type { EventItem } from './types'

const at = (id: string, start_datetime: string, time_zone: string) =>
  eventItem(id, id, { start_datetime, time_zone }) as unknown as EventItem

it('groups by the day at the venue, earliest day first', () => {
  const days = groupByDay([
    // 1 am on the 19th in Lahore, before 5 pm on the 18th in New York
    at('lahore', '2026-12-18T20:00:00Z', 'Asia/Karachi'),
    at('new-york', '2026-12-18T22:00:00Z', 'America/New_York'),
    at('lahore-2', '2026-12-19T09:00:00Z', 'Asia/Karachi'),
  ])

  expect(
    days.map(([day, events]) => [day, events.map(({ id }) => id)]),
  ).toEqual([
    ['2026-12-18', ['new-york']],
    ['2026-12-19', ['lahore', 'lahore-2']],
  ])
})
