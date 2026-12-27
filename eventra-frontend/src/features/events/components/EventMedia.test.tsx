import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { eventItem } from '@/test/render-page'
import type { EventItem } from '../types'
import { EventMedia } from './EventMedia'

const PHOTO = 'https://media.example/event.webp'
const VENUE_PHOTO = 'https://media.example/venue.webp'
const MATCH = {
  event_type: 'sports_match',
  home_team: { id: 'h', name: 'Riverside FC', logo: null },
  away_team: { id: 'a', name: 'Northgate United', logo: null },
}

function show(extra: object, eager = false) {
  const event = eventItem('e1', 'Open Mic', {
    photo: null,
    venue: { photo: VENUE_PHOTO },
    home_team: null,
    away_team: null,
    ...extra,
  }) as unknown as EventItem
  return render(<EventMedia event={event} eager={eager} />).container
}

describe('EventMedia', () => {
  it('shows the event’s own photo before the venue’s or the teams', () => {
    expect(show({ photo: PHOTO }).querySelector('img')?.src).toBe(PHOTO)
    expect(show({ ...MATCH, photo: PHOTO }).querySelector('img')?.src).toBe(
      PHOTO,
    )
  })

  it('takes the small copy, or the full photo where it shows large', () => {
    const own = { photo: PHOTO, photo_small: 'https://media.example/s.webp' }
    const venue = {
      venue: { photo: VENUE_PHOTO, photo_small: own.photo_small },
    }
    for (const [event, full] of [
      [own, PHOTO],
      [venue, VENUE_PHOTO],
    ] as const) {
      expect(show(event).querySelector('img')?.src).toBe(own.photo_small)
      expect(show(event, true).querySelector('img')?.src).toBe(full)
    }
  })

  it('falls back to the venue’s photo, or the teams for a match', () => {
    expect(show({}).querySelector('img')?.src).toBe(VENUE_PHOTO)
    expect(show(MATCH).querySelector('img')).toBeNull()
    expect(screen.getByText('v')).toBeInTheDocument()
  })

  it('shows the category’s icon without a photo', () => {
    const container = show({ venue: null, category: { icon: 'theatre' } })
    expect(container.querySelector('svg')).toBeInTheDocument()
    expect(container).toHaveTextContent('')
  })

  it('shows the initial when the photo’s file is gone', () => {
    const container = show({ photo: PHOTO })
    fireEvent.error(container.querySelector('img')!)
    expect(container).toHaveTextContent('O.')
  })
})
