// Seats are bucketed in square cells of this many layout units, so a map tile
// only checks the seats near it
export const CELL = 24
// Seats are drawn once they're this many screen pixels across (radius)
export const MIN_SEAT_PX = 1.1
// A click picks a seat only when seats are this big; smaller, it zooms in
export const PICK_SEAT_PX = 2.5
// Canvas can't read CSS variables, so the map resolves these on its element
export const PALETTE = {
  seat: 'var(--muted-foreground)',
  line: 'var(--hairline-strong)',
  ink: 'var(--foreground)',
  pitch: 'var(--sand-raised)',
  decor: 'var(--sand-raised)',
  closed: 'var(--sand-raised)',
} as const
// The most the server lets a section have (LAYOUT_MAX_* in the backend's
// venues/constants.py)
export const MAX_ROWS = 200
export const MAX_SEATS_PER_ROW = 500
export const MAX_CHAIRS = 30
