import { describe, expect, it } from 'vitest'
import { hasEnded } from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import { canRefundPostponed, canReturnFree, ticketStatus } from './api'

const HOUR = 60 * 60 * 1000
const start = Date.parse('2026-11-14T14:00:00Z')
const was = '2026-11-07T14:00:00Z'

function event(
  status: EventItem['status'],
  postponed_from: string | null,
): EventItem {
  return {
    status,
    start_datetime: new Date(start).toISOString(),
    postponed_from,
  } as EventItem
}

describe('canRefundPostponed', () => {
  it('is offered until a day before the new start', () => {
    expect(canRefundPostponed(event('approved', was), start - 25 * HOUR)).toBe(
      true,
    )
    expect(canRefundPostponed(event('approved', was), start - 23 * HOUR)).toBe(
      false,
    )
  })

  it('is not offered for an event never postponed or since cancelled', () => {
    expect(canRefundPostponed(event('approved', null), start - 48 * HOUR)).toBe(
      false,
    )
    expect(canRefundPostponed(event('cancelled', was), start - 48 * HOUR)).toBe(
      false,
    )
  })
})

describe('canReturnFree', () => {
  it('is offered until the event starts', () => {
    expect(canReturnFree(event('approved', null), start - 1)).toBe(true)
    expect(canReturnFree(event('approved', null), start)).toBe(false)
  })

  it('is not offered once the event is cancelled', () => {
    expect(canReturnFree(event('cancelled', null), start - HOUR)).toBe(false)
  })

  it.each(['pending_approval', 'rejected'] as const)(
    'is offered while the event is %s',
    (status) => {
      expect(canReturnFree(event(status, null), start - HOUR)).toBe(true)
    },
  )
})

describe('ticketStatus', () => {
  const NOW = Date.parse('2026-12-08T12:00:00Z')
  const ended = {
    status: 'approved',
    end_datetime: '2026-12-08T11:00:00Z',
  } as const
  const ahead = {
    status: 'approved',
    end_datetime: '2026-12-09T11:00:00Z',
  } as const

  it('counts an event as over once it ends, or once it is completed', () => {
    expect(hasEnded(ended, NOW)).toBe(true)
    expect(hasEnded(ahead, NOW)).toBe(false)
    expect(hasEnded({ ...ahead, status: 'completed' }, NOW)).toBe(true)
  })

  it('calls a valid ticket for an event that is over "Expired"', () => {
    const done = {
      status: 'completed',
      end_datetime: ended.end_datetime,
    } as const
    expect(ticketStatus({ status: 'valid' }, done).label).toBe('Expired')
    expect(ticketStatus({ status: 'valid' }, undefined).label).toBe('Valid')
    expect(ticketStatus({ status: 'used' }, done)).toMatchObject({
      label: 'Used',
      closed: 'You were there.',
    })
    // Scanned at the door, and the event is still on
    const running = {
      status: 'approved',
      end_datetime: new Date(Date.now() + 3_600_000).toISOString(),
    } as const
    expect(ticketStatus({ status: 'used' }, running).closed).toBe(
      'This ticket was already used for entry.',
    )
  })
})
