import { describe, expect, it } from 'vitest'
import {
  bySeatOrder,
  duplicate,
  outline,
  overlaps,
  placeNew,
  placesIn,
  rowLabel,
  rowsFromGeometry,
  seatPlaces,
  sectionsOf,
  type ArcRows,
  type FillRows,
  type GridRows,
} from './core'
import { TEMPLATES } from './templates'

const grid: GridRows = {
  id: 'g',
  kind: 'rows',
  shape: 'grid',
  name: 'Main',
  rows: [
    ['A', 3],
    ['B', 2],
  ],
  x: 0,
  y: 0,
  rot: 0,
  rowGap: 10,
  seatGap: 10,
}
const flatOval: ArcRows = {
  id: 'a',
  kind: 'rows',
  shape: 'arc',
  name: 'L1',
  rows: [['A', 20]],
  cx: 0,
  cy: 0,
  r: 200,
  rowGap: 3,
  seatGap: 2,
  ky: 0.4,
  a0: 0,
  a1: 180,
}
const square: FillRows = {
  id: 'f',
  kind: 'rows',
  shape: 'fill',
  name: 'Stand',
  rows: [],
  points: [
    [0, 0],
    [100, 0],
    [100, 60],
    [0, 60],
  ],
  edge: 0,
  rowGap: 10,
  seatGap: 10,
}

describe('seat places', () => {
  it('labels rows like a theatre', () => {
    expect([0, 25, 26, 27].map(rowLabel)).toEqual(['A', 'Z', 'AA', 'AB'])
  })

  it('places exactly the saved seats, numbered per row', () => {
    const seats = seatPlaces(grid)
    expect(seats.map((s) => `${s.row}${s.n}`)).toEqual([
      'A1',
      'A2',
      'A3',
      'B1',
      'B2',
    ])
    expect(placesIn(grid)).toBe(5)
  })

  it('spaces seats evenly along a flat oval, not by angle', () => {
    const seats = seatPlaces(flatOval)
    const gaps = seats
      .slice(1)
      .map((s, i) => Math.hypot(s.x - seats[i].x, s.y - seats[i].y))
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.05)
  })

  it('fills a shape with rows parallel to its front edge, inside it', () => {
    const shape = { ...square, rows: rowsFromGeometry(square, 6) }
    expect(shape.rows.map(([, n]) => n)).toEqual([10, 10, 10, 10, 10, 10])
    for (const s of seatPlaces(shape)) {
      expect(s.x).toBeGreaterThan(0)
      expect(s.x).toBeLessThan(100)
      expect(s.y).toBeGreaterThan(0)
      expect(s.y).toBeLessThan(60)
    }
  })

  it('works rows out from the shape for the editor', () => {
    expect(rowsFromGeometry(grid, 3, 4)).toEqual([
      ['A', 4],
      ['B', 4],
      ['C', 4],
    ])
    const arc = rowsFromGeometry(flatOval, 2)
    expect(arc[1][1]).toBeGreaterThan(arc[0][1])
  })
})

describe('placeNew', () => {
  const layout = { elements: [grid] }

  it('moves a new section off the ones it would sit on, with a free name', () => {
    const { el, crowded } = placeNew(layout, { ...grid, id: 'new' })
    expect(crowded).toBe(false)
    expect(el.name).toBe('Main 2')
    expect(overlaps(outline(el), outline(grid))).toBe(false)
  })

  it('leaves a section in free space, and a drawn one where it was drawn', () => {
    const clear = { ...grid, id: 'far', name: 'Far', x: grid.x + 5000 }
    expect(placeNew(layout, clear).el).toEqual(clear)
    const drawn = placeNew(layout, { ...grid, id: 'drawn' }, false).el
    expect(outline(drawn)).toEqual(outline(grid))
    expect(drawn.name).toBe('Main 2')
  })
})

describe('duplicate', () => {
  it('puts the copy beside the original, renamed, overlapping nothing', () => {
    const layout = { elements: [grid] }
    const { copies, crowded } = duplicate(layout, [grid])
    expect(crowded).toBe(false)
    expect(copies[0].name).toBe('Main 2')
    expect(copies[0].id).not.toBe(grid.id)
    expect(overlaps(outline(copies[0]), outline(grid))).toBe(false)
  })

  it('skips a name another section has in different letter case', () => {
    const other = { ...grid, id: 'o', name: 'main 2', x: grid.x + 5000 }
    const layout = { elements: [grid, other] }
    expect(duplicate(layout, [grid]).copies[0].name).toBe('Main 3')
    const added = { ...grid, id: 'new', name: 'MAIN' }
    expect(placeNew(layout, added).el.name).toBe('MAIN 3')
  })

  it('continues a curved block round its own ring', () => {
    const block: ArcRows = { ...flatOval, name: 'L1', ky: 1, a0: 10, a1: 30 }
    const [copy] = duplicate({ elements: [block] }, [block]).copies as ArcRows[]
    expect(copy.name).toBe('L2')
    expect(copy.a0).toBeCloseTo(31.4)
  })
})

// The server refuses any key outside its allow-list (apps/venues/constants.py)
const ALLOWED: Record<string, string[]> = {
  'rows/arc': [
    'id',
    'kind',
    'name',
    'shape',
    'rows',
    'cx',
    'cy',
    'r',
    'rowGap',
    'seatGap',
    'ky',
    'a0',
    'a1',
  ],
  'rows/grid': [
    'id',
    'kind',
    'name',
    'shape',
    'rows',
    'x',
    'y',
    'rot',
    'rowGap',
    'seatGap',
  ],
  'rows/fill': [
    'id',
    'kind',
    'name',
    'shape',
    'rows',
    'points',
    'edge',
    'rowGap',
    'seatGap',
  ],
  table: ['id', 'kind', 'name', 'chairs', 'cx', 'cy', 'r'],
  standing: ['id', 'kind', 'name', 'capacity', 'points'],
  decor: ['id', 'kind', 'name', 'style', 'points', 'label'],
}

describe.each(Object.entries(TEMPLATES))('template %s', (_, template) => {
  const layout = template.build()

  it('uses only keys the server accepts, with unique ids and section names', () => {
    for (const el of layout.elements) {
      const kind = el.kind === 'rows' ? `rows/${el.shape}` : el.kind
      for (const key of Object.keys(el)) expect(ALLOWED[kind]).toContain(key)
    }
    const ids = layout.elements.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    const names = sectionsOf(layout).map((e) => e.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
  })

  it('has rows of 1 to 500 seats and fits a venue', () => {
    for (const el of sectionsOf(layout))
      if (el.kind === 'rows')
        for (const [, n] of el.rows) {
          expect(n).toBeGreaterThan(0)
          expect(n).toBeLessThanOrEqual(500)
        }
    const total = sectionsOf(layout).reduce((sum, el) => sum + placesIn(el), 0)
    expect(total).toBeGreaterThan(0)
    expect(total).toBeLessThanOrEqual(150_000)
  })
})

describe('bySeatOrder', () => {
  it('puts row AA after row Z, and seat 2 before seat 10', () => {
    const seats = ['AA1', 'B1', 'AB1', 'Z1', 'A10', 'A2'].map((seat) => ({
      section: 'Stalls',
      row_label: seat.replace(/\d+/, ''),
      seat_number: Number(seat.replace(/\D+/, '')),
    }))
    expect(
      seats.sort(bySeatOrder).map((s) => s.row_label + s.seat_number),
    ).toEqual(['A2', 'A10', 'B1', 'Z1', 'AA1', 'AB1'])
  })
})
