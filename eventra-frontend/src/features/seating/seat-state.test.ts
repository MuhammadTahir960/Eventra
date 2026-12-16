import { describe, expect, it } from 'vitest'
import { applySeatMessage, parseSeatMessage, lostHolds } from './seat-state'
import type { EventSeat, SeatMapData } from './types'
import { seatItem } from '@/test/render-page'

describe('parseSeatMessage', () => {
  it('accepts an update', () => {
    const body = JSON.stringify({
      type: 'seat_update',
      seats: [seatItem('s1', { status: 'held' })],
    })
    expect(parseSeatMessage(body)).toEqual({
      type: 'seat_update',
      seats: [seatItem('s1', { status: 'held' })],
    })
  })

  it.each([
    ['not json', 'nope'],
    ['a json string', '"hello"'],
    ['an unknown type', JSON.stringify({ type: 'hack', seats: [] })],
    ['the old snapshot', JSON.stringify({ type: 'initial_state', seats: [] })],
    ['missing seats', JSON.stringify({ type: 'seat_update' })],
    ['seats not an array', JSON.stringify({ type: 'seat_update', seats: 'x' })],
    [
      'a seat with a made-up status',
      JSON.stringify({
        type: 'seat_update',
        seats: [{ ...seatItem('s1', { status: 'held' }), status: 'free' }],
      }),
    ],
    [
      'a seat with no id',
      JSON.stringify({ type: 'seat_update', seats: [{ section: 'A' }] }),
    ],
  ])('rejects %s', (_label, body) => {
    expect(parseSeatMessage(body)).toBeNull()
  })
})

describe('applySeatMessage', () => {
  const map = (seats: EventSeat[]): SeatMapData => ({
    layout: { name: 'Main', elements: [] },
    closed_sections: [],
    seats,
  })
  const current = map([
    seatItem('s1', { status: 'available' }),
    seatItem('s2', { status: 'available' }),
  ])

  it('changes only the seats an update names', () => {
    const next = applySeatMessage(current, {
      type: 'seat_update',
      seats: [seatItem('s2', { status: 'held' })],
    })
    expect(next?.seats.map((s) => s.status)).toEqual(['available', 'held'])
  })

  it('does not mutate the previous state', () => {
    applySeatMessage(current, {
      type: 'seat_update',
      seats: [seatItem('s1', { status: 'booked' })],
    })
    expect(current.seats[0].status).toBe('available')
  })

  it('ignores updates for seats it does not know', () => {
    const next = applySeatMessage(current, {
      type: 'seat_update',
      seats: [seatItem('other', { status: 'held' })],
    })
    expect(next).toEqual(current)
  })

  it('waits for the base map before applying updates', () => {
    expect(
      applySeatMessage(undefined, {
        type: 'seat_update',
        seats: [seatItem('s1', { status: 'held' })],
      }),
    ).toBeUndefined()
  })
})

describe('lostHolds', () => {
  it('finds places in the cart that are no longer held', () => {
    const seats = [
      seatItem('s1', { status: 'held' }),
      seatItem('s2', { status: 'available' }),
      seatItem('s3', { status: 'booked' }),
      seatItem('s4', { status: 'closed' }),
    ]
    const lost = lostHolds(seats, new Set(['s1', 's2', 's3', 's4']))
    expect(lost.map((s) => s.id)).toEqual(['s2', 's3', 's4'])
  })

  it('ignores places that are not in the cart', () => {
    expect(
      lostHolds([seatItem('s1', { status: 'available' })], new Set()),
    ).toEqual([])
  })
})
