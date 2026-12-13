// Starting layouts an admin can build a venue's seat map from; each builds in
// the saved format.
import {
  ellipsePoints,
  rowLabel,
  rowsFromGeometry,
  type ArcRows,
  type Element,
  type GridRows,
  type Layout,
} from './core'

type Point = [number, number]
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]
const ids = () => {
  let n = 0
  return () => `e${++n}`
}
type Id = () => string

interface ArcSpec {
  cx: number
  cy: number
  r: number
  rows: number
  rowGap: number
  seatGap: number
  ky?: number
  from: number
  to: number
  blocks: number
  aisle?: number
}
function arc(el: Omit<ArcRows, 'rows'>, rowCount: number): ArcRows {
  const base = { ...el, rows: [] } as ArcRows
  return { ...base, rows: rowsFromGeometry(base, rowCount) }
}
function grid(
  el: Omit<GridRows, 'rows'>,
  rowCount: number,
  cols: number,
): GridRows {
  return {
    ...el,
    rows: Array.from({ length: rowCount }, (_, i) => [rowLabel(i), cols]),
  }
}
function arcRing(id: Id, prefix: string, o: ArcSpec): ArcRows[] {
  const span = (o.to - o.from) / o.blocks
  const aisle = o.aisle ?? 1.4
  return Array.from({ length: o.blocks }, (_, b) =>
    arc(
      {
        id: id(),
        kind: 'rows',
        shape: 'arc',
        name: prefix + (b + 1),
        cx: o.cx,
        cy: o.cy,
        r: o.r,
        rowGap: o.rowGap,
        seatGap: o.seatGap,
        ky: o.ky ?? 1,
        a0: +(o.from + b * span + aisle / 2).toFixed(2),
        a1: +(o.from + (b + 1) * span - aisle / 2).toFixed(2),
      },
      o.rows,
    ),
  )
}
interface StandSpec {
  dir: 'N' | 'S' | 'W' | 'E'
  x0: number
  y0: number
  length: number
  blocks: number
  rows: number
  rowGap: number
  seatGap: number
  aisle?: number
}
// A straight stand of blocks on one side of a field; rows run away from it
function straightStand(id: Id, prefix: string, o: StandSpec): GridRows[] {
  const bl = o.length / o.blocks
  const aisle = o.aisle ?? 4
  const cols = Math.max(1, Math.floor((bl - aisle) / o.seatGap) + 1)
  return Array.from({ length: o.blocks }, (_, b) => {
    const t = b * bl + aisle / 2
    const [x, y, rot] =
      o.dir === 'S'
        ? [o.x0 + t, o.y0, 0]
        : o.dir === 'N'
          ? [o.x0 + o.length - t, o.y0, 180]
          : o.dir === 'W'
            ? [o.x0, o.y0 + t, 90]
            : [o.x0, o.y0 + o.length - t, -90]
    return grid(
      {
        id: id(),
        kind: 'rows',
        shape: 'grid',
        name: prefix + (o.blocks > 1 ? ` ${b + 1}` : ''),
        x: +x.toFixed(1),
        y: +y.toFixed(1),
        rot,
        rowGap: o.rowGap,
        seatGap: o.seatGap,
      },
      o.rows,
      cols,
    )
  })
}
interface BowlSpec {
  gap: number
  rows: number
  rowGap: number
  seatGap: number
  aisle?: number
  longBlocks: number
  endBlocks: number
  corners?: boolean
  names?: [string, string, string, string]
}
// Four straight stands round a field, optionally joined by curved corners
function rectBowl(id: Id, [x0, y0, x1, y1]: number[], o: BowlSpec): Element[] {
  const base = {
    rows: o.rows,
    rowGap: o.rowGap,
    seatGap: o.seatGap,
    aisle: o.aisle,
  }
  const n = o.names ?? ['North', 'South', 'West', 'East']
  const out: Element[] = [
    ...straightStand(id, n[0], {
      ...base,
      dir: 'N',
      x0,
      y0: y0 - o.gap,
      length: x1 - x0,
      blocks: o.longBlocks,
    }),
    ...straightStand(id, n[1], {
      ...base,
      dir: 'S',
      x0,
      y0: y1 + o.gap,
      length: x1 - x0,
      blocks: o.longBlocks,
    }),
    ...straightStand(id, n[2], {
      ...base,
      dir: 'W',
      x0: x0 - o.gap,
      y0,
      length: y1 - y0,
      blocks: o.endBlocks,
    }),
    ...straightStand(id, n[3], {
      ...base,
      dir: 'E',
      x0: x1 + o.gap,
      y0,
      length: y1 - y0,
      blocks: o.endBlocks,
    }),
  ]
  if (o.corners)
    for (const [name, cx, cy, a] of [
      ['NE', x1, y0, -90],
      ['SE', x1, y1, 0],
      ['SW', x0, y1, 90],
      ['NW', x0, y0, 180],
    ] as const)
      out.push(
        arc(
          {
            id: id(),
            kind: 'rows',
            shape: 'arc',
            name: `${name} corner`,
            cx,
            cy,
            r: o.gap,
            rowGap: o.rowGap,
            seatGap: o.seatGap,
            ky: 1,
            a0: a + 4,
            a1: a + 86,
          },
          o.rows,
        ),
      )
  return out
}
const racetrack = (
  cx: number,
  cy: number,
  L: number,
  R: number,
  n = 20,
): Point[] => [
  ...ellipsePoints(cx + L / 2, cy, R, R, n, -90, 90),
  ...ellipsePoints(cx - L / 2, cy, R, R, n, 90, 270),
]
const round1 = (points: Point[]): Point[] =>
  points.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)])
const decor = (
  id: Id,
  name: string,
  style: 'stage' | 'pitch' | 'other',
  points: Point[],
  label?: boolean,
): Element => ({
  id: id(),
  kind: 'decor',
  name,
  style,
  points: round1(points),
  ...(label === false ? { label } : {}),
})
const table = (
  id: Id,
  name: string,
  cx: number,
  cy: number,
  r: number,
  chairs: number,
): Element => ({
  id: id(),
  kind: 'table',
  name,
  cx,
  cy,
  r,
  chairs,
})
const standing = (
  id: Id,
  name: string,
  capacity: number,
  points: Point[],
): Element => ({
  id: id(),
  kind: 'standing',
  name,
  capacity,
  points: round1(points),
})

interface Template {
  label: string
  group: 'Stadiums and sport' | 'Arenas, halls and rooms'
  build: () => Layout
}

export const TEMPLATES: Record<string, Template> = {
  cricket: {
    label: 'Cricket stadium',
    group: 'Stadiums and sport',
    build() {
      const id = ids(),
        cx = 600,
        cy = 450,
        ky = 0.8
      return {
        elements: [
          decor(
            id,
            'Outfield',
            'pitch',
            ellipsePoints(cx, cy, 186, 186 * ky, 72),
          ),
          decor(id, 'Pitch', 'stage', rect(cx - 7, cy - 40, cx + 7, cy + 40)),
          ...arcRing(id, 'L', {
            cx,
            cy,
            r: 196,
            rows: 30,
            rowGap: 2.6,
            seatGap: 1.6,
            ky,
            from: -90,
            to: 270,
            blocks: 24,
          }),
          ...arcRing(id, 'M', {
            cx,
            cy,
            r: 280,
            rows: 24,
            rowGap: 2.6,
            seatGap: 1.6,
            ky,
            from: -90,
            to: 270,
            blocks: 24,
          }),
          ...arcRing(id, 'U', {
            cx,
            cy,
            r: 348,
            rows: 44,
            rowGap: 2.6,
            seatGap: 1.6,
            ky,
            from: -90,
            to: 270,
            blocks: 24,
          }),
        ],
      }
    },
  },
  football: {
    label: 'Football stadium',
    group: 'Stadiums and sport',
    build() {
      const id = ids(),
        pitch = [390, 315, 810, 587]
      return {
        elements: [
          decor(
            id,
            'Pitch',
            'pitch',
            rect(pitch[0], pitch[1], pitch[2], pitch[3]),
          ),
          ...rectBowl(id, pitch, {
            gap: 30,
            rows: 44,
            rowGap: 2.6,
            seatGap: 1.6,
            longBlocks: 5,
            endBlocks: 3,
            corners: true,
          }),
        ],
      }
    },
  },
  baseball: {
    label: 'Baseball park',
    group: 'Stadiums and sport',
    build() {
      const id = ids(),
        hx = 600,
        hy = 640
      return {
        elements: [
          decor(id, 'Outfield', 'pitch', [
            [hx, hy],
            ...ellipsePoints(hx, hy, 330, 330, 24, -135, -45),
          ]),
          decor(id, 'Infield', 'stage', [
            [hx, hy],
            [hx + 64, hy - 64],
            [hx, hy - 128],
            [hx - 64, hy - 64],
          ]),
          ...arcRing(id, 'F', {
            cx: hx,
            cy: hy,
            r: 110,
            rows: 30,
            rowGap: 2.6,
            seatGap: 1.6,
            from: -40,
            to: 220,
            blocks: 10,
          }),
          ...arcRing(id, 'D', {
            cx: hx,
            cy: hy,
            r: 200,
            rows: 25,
            rowGap: 2.6,
            seatGap: 1.6,
            from: -30,
            to: 210,
            blocks: 10,
          }),
          ...arcRing(id, 'Bleachers ', {
            cx: hx,
            cy: hy,
            r: 350,
            rows: 20,
            rowGap: 2.6,
            seatGap: 1.6,
            from: -128,
            to: -52,
            blocks: 3,
          }),
        ],
      }
    },
  },
  athletics: {
    label: 'Athletics stadium',
    group: 'Stadiums and sport',
    build() {
      const id = ids(),
        cx = 600,
        cy = 450,
        L = 340,
        R = 150
      const stand = {
        length: L,
        blocks: 4,
        rows: 35,
        rowGap: 2.6,
        seatGap: 1.6,
      }
      return {
        elements: [
          decor(id, 'Track', 'other', racetrack(cx, cy, L, R), false),
          decor(id, 'Infield', 'pitch', racetrack(cx, cy, L, R - 28)),
          ...straightStand(id, 'Main stand', {
            ...stand,
            dir: 'N',
            x0: cx - L / 2,
            y0: cy - R - 22,
          }),
          ...straightStand(id, 'Back straight', {
            ...stand,
            dir: 'S',
            x0: cx - L / 2,
            y0: cy + R + 22,
          }),
          ...arcRing(id, 'East bend ', {
            cx: cx + L / 2,
            cy,
            r: R + 22,
            rows: 30,
            rowGap: 2.6,
            seatGap: 1.6,
            from: -88,
            to: 88,
            blocks: 4,
          }),
          ...arcRing(id, 'West bend ', {
            cx: cx - L / 2,
            cy,
            r: R + 22,
            rows: 30,
            rowGap: 2.6,
            seatGap: 1.6,
            from: 92,
            to: 268,
            blocks: 4,
          }),
        ],
      }
    },
  },
  court: {
    label: 'Indoor court arena',
    group: 'Stadiums and sport',
    build() {
      const id = ids(),
        court = [360, 325, 640, 475]
      return {
        elements: [
          decor(
            id,
            'Court',
            'pitch',
            rect(court[0], court[1], court[2], court[3]),
          ),
          ...rectBowl(id, court, {
            gap: 16,
            rows: 2,
            rowGap: 5,
            seatGap: 4,
            longBlocks: 1,
            endBlocks: 1,
            names: ['Courtside N', 'Courtside S', 'Courtside W', 'Courtside E'],
          }),
          ...rectBowl(id, court, {
            gap: 40,
            rows: 18,
            rowGap: 4,
            seatGap: 3,
            longBlocks: 3,
            endBlocks: 2,
            corners: true,
          }),
        ],
      }
    },
  },
  fight: {
    label: 'Fight night arena',
    group: 'Stadiums and sport',
    build() {
      const id = ids(),
        cx = 500,
        cy = 400
      return {
        elements: [
          decor(
            id,
            'Entrance stage',
            'stage',
            rect(cx - 80, 120, cx + 80, 158),
          ),
          decor(id, 'Ramp', 'other', rect(cx - 8, 158, cx + 8, cy - 34)),
          decor(id, 'Ring', 'stage', rect(cx - 34, cy - 34, cx + 34, cy + 34)),
          ...rectBowl(id, [cx - 60, cy - 60, cx + 60, cy + 60], {
            gap: 6,
            rows: 4,
            rowGap: 5,
            seatGap: 4.2,
            aisle: 18,
            longBlocks: 2,
            endBlocks: 1,
            names: ['Ringside N', 'Ringside S', 'Ringside W', 'Ringside E'],
          }),
          ...rectBowl(id, [cx - 90, cy - 90, cx + 90, cy + 90], {
            gap: 4,
            rows: 14,
            rowGap: 5,
            seatGap: 4.2,
            aisle: 20,
            longBlocks: 2,
            endBlocks: 1,
            names: ['Floor N', 'Floor S', 'Floor W', 'Floor E'],
          }),
          ...arcRing(id, 'T', {
            cx,
            cy,
            r: 205,
            rows: 24,
            rowGap: 2.6,
            seatGap: 2,
            ky: 0.95,
            from: -60,
            to: 240,
            blocks: 12,
          }),
        ],
      }
    },
  },
  arena: {
    label: 'Concert arena',
    group: 'Arenas, halls and rooms',
    build() {
      const id = ids(),
        cx = 500,
        cy = 150
      return {
        elements: [
          decor(id, 'Stage', 'stage', rect(390, 70, 610, 150)),
          standing(id, 'Standing pit', 3000, [
            [360, 172],
            [640, 172],
            [700, 330],
            [300, 330],
          ]),
          ...arcRing(id, 'B', {
            cx,
            cy,
            r: 300,
            rows: 22,
            rowGap: 3.4,
            seatGap: 2.4,
            from: 12,
            to: 168,
            blocks: 8,
          }),
          ...arcRing(id, 'U', {
            cx,
            cy,
            r: 388,
            rows: 20,
            rowGap: 3.4,
            seatGap: 2.4,
            from: 6,
            to: 174,
            blocks: 10,
          }),
        ],
      }
    },
  },
  theatre: {
    label: 'Theatre',
    group: 'Arenas, halls and rooms',
    build() {
      const id = ids(),
        cx = 500,
        cy = 70
      const block = (
        name: string,
        r: number,
        rows: number,
        a0: number,
        a1: number,
      ) =>
        arc(
          {
            id: id(),
            kind: 'rows',
            shape: 'arc',
            name,
            cx,
            cy,
            r,
            rowGap: 9,
            seatGap: 7.5,
            ky: 1,
            a0,
            a1,
          },
          rows,
        )
      return {
        elements: [
          decor(id, 'Stage', 'stage', rect(340, 10, 660, 90)),
          block('Front stalls', 95, 5, 48, 132),
          block('Stalls left', 150, 16, 105.5, 136),
          block('Stalls centre', 150, 16, 75, 104),
          block('Stalls right', 150, 16, 44, 74),
          block('Balcony', 318, 8, 46, 134),
        ],
      }
    },
  },
  qawwali: {
    label: 'Qawwali mehfil',
    group: 'Arenas, halls and rooms',
    build() {
      const id = ids()
      const tables: Element[] = []
      for (let r = 0; r < 2; r++)
        for (let c = 0; c < 5; c++)
          tables.push(
            table(
              id,
              `T${r * 5 + c + 1}`,
              340 + c * 80 + (r ? 20 : 0),
              300 + r * 62,
              13,
              8,
            ),
          )
      const chairs = (name: string, x: number) =>
        grid(
          {
            id: id(),
            kind: 'rows',
            shape: 'grid',
            name,
            x,
            y: 420,
            rot: 0,
            rowGap: 14,
            seatGap: 11,
          },
          12,
          15,
        )
      return {
        elements: [
          decor(id, 'Stage', 'stage', rect(360, 40, 640, 120)),
          standing(id, 'Farshi seating', 250, rect(310, 140, 690, 255)),
          ...tables,
          chairs('Chairs left', 300),
          chairs('Chairs right', 535),
        ],
      }
    },
  },
  comedy: {
    label: 'Comedy club',
    group: 'Arenas, halls and rooms',
    build() {
      const id = ids()
      const tables: Element[] = []
      let t = 0
      for (const [x0, y, n] of [
        [220, 175, 5],
        [265, 245, 4],
        [220, 315, 5],
      ])
        for (let c = 0; c < n; c++)
          tables.push(table(id, `T${++t}`, x0 + c * 90, y, 11, 4))
      return {
        elements: [
          decor(
            id,
            'Stage',
            'stage',
            ellipsePoints(400, 60, 110, 55, 24, 0, 180),
          ),
          ...tables,
          grid(
            {
              id: id(),
              kind: 'rows',
              shape: 'grid',
              name: 'Bar seats',
              x: 196,
              y: 395,
              rot: 0,
              rowGap: 20,
              seatGap: 17.5,
            },
            2,
            24,
          ),
          decor(id, 'Bar', 'other', rect(190, 450, 610, 478)),
        ],
      }
    },
  },
  esports: {
    label: 'Esports / LAN',
    group: 'Arenas, halls and rooms',
    build() {
      const id = ids()
      return {
        elements: [
          decor(id, 'Main screen', 'other', rect(250, 30, 750, 46)),
          decor(id, 'Player stage', 'stage', rect(340, 66, 660, 160)),
          standing(id, 'Floor', 1200, rect(200, 190, 800, 500)),
          grid(
            {
              id: id(),
              kind: 'rows',
              shape: 'grid',
              name: 'Left bleachers',
              x: 175,
              y: 195,
              rot: 90,
              rowGap: 11,
              seatGap: 10,
            },
            12,
            30,
          ),
          grid(
            {
              id: id(),
              kind: 'rows',
              shape: 'grid',
              name: 'Right bleachers',
              x: 825,
              y: 495,
              rot: -90,
              rowGap: 11,
              seatGap: 10,
            },
            12,
            30,
          ),
        ],
      }
    },
  },
  workshop: {
    label: 'Workshop room',
    group: 'Arenas, halls and rooms',
    build() {
      const id = ids()
      const block = (name: string, x: number) =>
        grid(
          {
            id: id(),
            kind: 'rows',
            shape: 'grid',
            name,
            x,
            y: 110,
            rot: 0,
            rowGap: 30,
            seatGap: 18,
          },
          8,
          6,
        )
      return {
        elements: [
          decor(id, 'Screen', 'other', rect(300, 40, 600, 52)),
          block('Left', 250),
          block('Right', 560),
        ],
      }
    },
  },
}
