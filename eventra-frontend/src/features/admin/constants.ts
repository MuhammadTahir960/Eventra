import type { VenueShape } from '@/features/seating/layout/shapes'

// Names for the seat map's shapes (the list itself is in seating/layout/shapes.ts)
export const VENUE_SHAPE_LABEL: Record<VenueShape, string> = {
  oval: 'Oval (stadium)',
  circle: 'Circle (arena)',
  rectangle: 'Rectangle (hall)',
  u_shape: 'U-shape',
  semicircle: 'Semicircle (theatre)',
}

// Matches the backend's shared image validators (apps/common/validators.py)
export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp'

export const MAX_PHOTO_MB = 5

export const VENUE_EDITOR_STEPS = ['Place', 'Seat map']

export const VENUE_DETAILS_FORM = 'venue-details'

export const VENUE_SEATS_FORM = 'venue-seats'
