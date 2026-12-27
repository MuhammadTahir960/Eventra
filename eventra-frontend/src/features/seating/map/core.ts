import { MAX_SEATS_PER_ROW } from './constants'

// The venue layout core: geometry and seat places, no DOM. A layout is saved
// exactly in this shape; the server (apps/venues/layouts.py) checks it and
// builds seats from `rows`.

type RowSpec = [label: string, seats: number]
type Point = [number, number]

interface Base {
  id: string
  name: string
}
export interface ArcRows extends Base {
  kind: 'rows'
  shape: 'arc'
  rows: RowSpec[]
  cx: number
  cy: number
  r: number
  rowGap: number
  seatGap: number
  // 1 = circle; below 1 squashes the ring into an oval
  ky: number
  a0: number
  a1: number
}
export interface GridRows extends Base {
  kind: 'rows'
  shape: 'grid'
  rows: RowSpec[]
  x: number
  y: number
  rot: number
  rowGap: number
  seatGap: number
}
// Rows run parallel to one side of a drawn shape, clipped to it
export interface FillRows extends Base {
  kind: 'rows'
  shape: 'fill'
  rows: RowSpec[]
  points: Point[]
  // The corner the front edge starts from: rows run along points[edge] → points[edge + 1]
  edge: number
  rowGap: number
  seatGap: number
}
export interface Table extends Base {
  kind: 'table'
  chairs: number
  cx: number
  cy: number
  r: number
}
export interface Standing extends Base {
  kind: 'standing'
  capacity: number
  points: Point[]
}
interface Decor extends Base {
  kind: 'decor'
  style: 'stage' | 'pitch' | 'other'
  points: Point[]
  label?: boolean
}
export type Rows = ArcRows | GridRows | FillRows
export type Element = Rows | Table | Standing | Decor
export type Section = Rows | Table | Standing
export interface Layout {
  elements: Element[]
}

export interface SeatPlace {
  // Matches an EventSeat: section, row_label ('' for a table's chairs), seat_number
  key: string
  section: string
  row: string
  n: number
  x: number
  y: number
  r: number
}

const TAU = Math.PI * 2
// The server's limit per row (apps/venues/constants.py)
const rad = (d: number) => (d * Math.PI) / 180

export const seatKey = (section: string, row: string, n: number) =>
  `${section}\u0000${row}\u0000${n}`
export const seatOfKey = (key: string) => {
  const [section, row, n] = key.split('\u0000')
  return { section, row, n: Number(n) }
}
export const sectionOfKey = (key: string) => seatOfKey(key).section

export const isSection = (el: Element): el is Section => el.kind !== 'decor'
export const sectionsOf = (layout: Layout) => layout.elements.filter(isSection)

// Places a section sells: seats for rows and tables, capacity for standing
export function placesIn(el: Section): number {
  if (el.kind === 'rows') return el.rows.reduce((sum, [, n]) => sum + n, 0)
  return el.kind === 'table' ? el.chairs : el.capacity
}

export const placesOf = (sections: Section[]) =>
  sections.reduce((sum, el) => sum + placesIn(el), 0)

// A, B … Z, AA, AB … like a theatre's rows
export function rowLabel(i: number): string {
  let label = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26))
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label
  return label
}

// Natural order for section names: "S2" before "S10"
export function compareNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

interface SeatPosition {
  section: string
  row_label: string
  seat_number: number
}

export function bySeatOrder(a: SeatPosition, b: SeatPosition): number {
  return (
    compareNatural(a.section, b.section) ||
    // Rows run A to Z, then AA, AB: a longer label is further back
    a.row_label.length - b.row_label.length ||
    compareNatural(a.row_label, b.row_label) ||
    a.seat_number - b.seat_number
  )
}

// ---------- arcs: seats spaced evenly along the curve, not by angle ----------

const ARC_STEPS = 64

function arcPoint(el: ArcRows, R: number, a: number): Point {
  return [el.cx + Math.cos(a) * R, el.cy + Math.sin(a) * R * el.ky]
}

// Cumulative lengths along one row's curve, for even spacing on flat ovals
function arcSamples(el: ArcRows, R: number) {
  const a0 = rad(el.a0)
  const a1 = rad(el.a1)
  const lengths = [0]
  let [px, py] = arcPoint(el, R, a0)
  for (let k = 1; k <= ARC_STEPS; k++) {
    const [x, y] = arcPoint(el, R, a0 + ((a1 - a0) * k) / ARC_STEPS)
    lengths.push(lengths[k - 1] + Math.hypot(x - px, y - py))
    ;[px, py] = [x, y]
  }
  return { a0, a1, lengths, total: lengths[ARC_STEPS] }
}

function arcAt(
  el: ArcRows,
  R: number,
  s: ReturnType<typeof arcSamples>,
  d: number,
): Point {
  let k = 1
  while (k < ARC_STEPS && s.lengths[k] < d) k++
  const span = s.lengths[k] - s.lengths[k - 1] || 1
  const t = (k - 1 + (d - s.lengths[k - 1]) / span) / ARC_STEPS
  return arcPoint(el, R, s.a0 + (s.a1 - s.a0) * t)
}

const centre = (points: Point[]): Point => [
  points.reduce((sum, p) => sum + p[0], 0) / points.length,
  points.reduce((sum, p) => sum + p[1], 0) / points.length,
]

// Turns a place in a grid's own rows and columns into a place on the map
function gridPoint(el: { x: number; y: number; rot: number }) {
  const c = Math.cos(rad(el.rot))
  const s = Math.sin(rad(el.rot))
  return ([x, y]: Point): Point => [el.x + x * c - y * s, el.y + x * s + y * c]
}

// ---------- shape filled with rows ----------

// The inward unit normal of the front edge, and that edge's start and direction
function fillFrame(el: FillRows) {
  const p = el.points
  const a = p[el.edge]
  const b = p[(el.edge + 1) % p.length]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const dir: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
  let normal: Point = [-dir[1], dir[0]]
  // Point the normal at the shape's centre, so rows step inwards
  const [cx, cy] = centre(p)
  if ((cx - a[0]) * normal[0] + (cy - a[1]) * normal[1] < 0)
    normal = [-normal[0], -normal[1]]
  return { a, dir, normal }
}

// Where the line through `origin` along `dir` is inside the polygon, as
// [from, to] distances along `dir`
function insideSpans(
  points: Point[],
  origin: Point,
  dir: Point,
): [number, number][] {
  const hits: number[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const q = points[(i + 1) % points.length]
    const e: Point = [q[0] - p[0], q[1] - p[1]]
    const denom = dir[0] * e[1] - dir[1] * e[0]
    if (Math.abs(denom) < 1e-9) continue
    const wx = p[0] - origin[0]
    const wy = p[1] - origin[1]
    const t = (wx * e[1] - wy * e[0]) / denom
    const u = (wx * dir[1] - wy * dir[0]) / denom
    if (u >= 0 && u < 1) hits.push(t)
  }
  hits.sort((x, y) => x - y)
  const spans: [number, number][] = []
  for (let i = 0; i + 1 < hits.length; i += 2)
    spans.push([hits[i], hits[i + 1]])
  return spans
}

function fillRowSpans(el: FillRows, i: number) {
  const { a, dir, normal } = fillFrame(el)
  const offset = el.rowGap * (i + 0.5)
  const origin: Point = [a[0] + normal[0] * offset, a[1] + normal[1] * offset]
  // Trim half a seat at each end so seats stay inside the outline
  const spans = insideSpans(el.points, origin, dir)
    .map(
      ([s, e]) => [s + el.seatGap / 2, e - el.seatGap / 2] as [number, number],
    )
    .filter(([s, e]) => e >= s)
  return { origin, dir, spans }
}

// ---------- seat places ----------

const seatRadius = (seatGap: number, rowGap: number) =>
  0.36 * Math.min(seatGap, rowGap)

// Every seat of a section, placed from its saved row counts
export function seatPlaces(el: Element): SeatPlace[] {
  const out: SeatPlace[] = []
  const push = (row: string, n: number, [x, y]: Point, r: number) =>
    out.push({
      key: seatKey(el.name, row, n),
      section: el.name,
      row,
      n,
      x,
      y,
      r,
    })

  if (el.kind === 'rows' && el.shape === 'arc') {
    const r = seatRadius(el.seatGap, el.rowGap)
    el.rows.forEach(([label, count], i) => {
      const R = el.r + i * el.rowGap
      const s = arcSamples(el, R)
      for (let j = 0; j < count; j++)
        push(label, j + 1, arcAt(el, R, s, (s.total * (j + 0.5)) / count), r)
    })
  } else if (el.kind === 'rows' && el.shape === 'grid') {
    const at = gridPoint(el)
    const r = seatRadius(el.seatGap, el.rowGap)
    el.rows.forEach(([label, count], i) => {
      for (let j = 0; j < count; j++)
        push(label, j + 1, at([j * el.seatGap, i * el.rowGap]), r)
    })
  } else if (el.kind === 'rows') {
    const r = seatRadius(el.seatGap, el.rowGap)
    el.rows.forEach(([label, count], i) => {
      const { origin, dir, spans } = fillRowSpans(el, i)
      const total = spans.reduce((sum, [a, b]) => sum + (b - a), 0)
      let n = 0
      for (const [from, to] of spans) {
        // This span's share of the row's saved seats
        const here =
          spans.length === 1
            ? count
            : Math.round((count * (to - from)) / (total || 1))
        for (let j = 0; j < here && n < count; j++, n++) {
          const d =
            here === 1 ? (from + to) / 2 : from + ((to - from) * j) / (here - 1)
          push(
            label,
            n + 1,
            [origin[0] + dir[0] * d, origin[1] + dir[1] * d],
            r,
          )
        }
      }
    })
  } else if (el.kind === 'table') {
    const ring = el.r * 1.55
    const r = Math.min(el.r * 0.32, ((Math.PI * ring) / el.chairs) * 0.42)
    for (let j = 0; j < el.chairs; j++) {
      const a = -Math.PI / 2 + (TAU * j) / el.chairs
      push(
        '',
        j + 1,
        [el.cx + Math.cos(a) * ring, el.cy + Math.sin(a) * ring],
        r,
      )
    }
  }
  return out
}

// ---------- the editor's side: rows from the shape ----------

// How many rows of how many seats a shape holds. The editor saves the result;
// buyers and the server only ever read the saved `rows`.
export function rowsFromGeometry(
  el: Rows,
  rowCount: number,
  perRow?: number,
): RowSpec[] {
  const rows: RowSpec[] = []
  for (let i = 0; i < rowCount; i++) {
    let seats: number
    if (el.shape === 'grid') seats = perRow ?? el.rows[0]?.[1] ?? 1
    else if (el.shape === 'arc')
      seats = Math.floor(
        arcSamples(el, el.r + i * el.rowGap).total / el.seatGap,
      )
    else {
      const { spans } = fillRowSpans(el, i)
      seats = spans.reduce(
        (sum, [a, b]) => sum + Math.floor((b - a) / el.seatGap) + 1,
        0,
      )
    }
    if (seats < 1) break
    rows.push([rowLabel(i), Math.min(seats, MAX_SEATS_PER_ROW)])
  }
  return rows
}

// ---------- outlines, anchors, moving ----------

export function ellipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  n = 64,
  a0 = 0,
  a1 = 360,
): Point[] {
  const out: Point[] = []
  for (let i = 0; i <= n; i++) {
    const a = rad(a0 + ((a1 - a0) * i) / n)
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry])
  }
  return out
}

export function outline(el: Element): Point[] {
  if (el.kind === 'rows' && el.shape === 'arc') {
    const inner = el.r - el.rowGap * 0.6
    const outer = el.r + (el.rows.length - 0.4) * el.rowGap
    const out: Point[] = []
    for (let k = 0; k <= 16; k++)
      out.push(arcPoint(el, inner, rad(el.a0 + ((el.a1 - el.a0) * k) / 16)))
    for (let k = 16; k >= 0; k--)
      out.push(arcPoint(el, outer, rad(el.a0 + ((el.a1 - el.a0) * k) / 16)))
    return out
  }
  if (el.kind === 'rows' && el.shape === 'grid') {
    const g = el.seatGap
    const h = el.rowGap
    const cols = Math.max(1, ...el.rows.map(([, n]) => n))
    const corners: Point[] = [
      [-g * 0.6, -h * 0.6],
      [(cols - 0.4) * g, -h * 0.6],
      [(cols - 0.4) * g, (el.rows.length - 0.4) * h],
      [-g * 0.6, (el.rows.length - 0.4) * h],
    ]
    return corners.map(gridPoint(el))
  }
  if (el.kind === 'table')
    return ellipsePoints(el.cx, el.cy, el.r * 2.1, el.r * 2.1, 32)
  return el.points
}

export function anchorOf(el: Element): Point {
  if (el.kind === 'rows' && el.shape === 'arc')
    return arcPoint(
      el,
      el.r + (el.rowGap * el.rows.length) / 2,
      rad((el.a0 + el.a1) / 2),
    )
  if (el.kind === 'table') return [el.cx, el.cy]
  return centre(outline(el))
}

// A copy of `el` moved by (dx, dy)
export function translated<T extends Element>(
  el: T,
  dx: number,
  dy: number,
): T {
  if (el.kind === 'table' || (el.kind === 'rows' && el.shape === 'arc'))
    return { ...el, cx: el.cx + dx, cy: el.cy + dy }
  if (el.kind === 'rows' && el.shape === 'grid')
    return { ...el, x: el.x + dx, y: el.y + dy }
  return {
    ...el,
    points: (el as Standing).points.map(([x, y]) => [x + dx, y + dy]),
  } as T
}

// ---------- overlap, for placing a duplicate in free space ----------

function pointIn([x, y]: Point, poly: Point[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      inside = !inside
  }
  return inside
}

function edgesCross(A: Point[], B: Point[]): boolean {
  const o = (p: Point, q: Point, r: Point) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  for (let i = 0; i < A.length; i++) {
    const a = A[i]
    const b = A[(i + 1) % A.length]
    for (let j = 0; j < B.length; j++) {
      const c = B[j]
      const d = B[(j + 1) % B.length]
      if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return true
    }
  }
  return false
}

export function bbox(P: Point[]): [number, number, number, number] {
  const xs = P.map((p) => p[0])
  const ys = P.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

export function overlaps(A: Point[], B: Point[]): boolean {
  const a = bbox(A)
  const b = bbox(B)
  if (a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]) return false
  return (
    A.some((p) => pointIn(p, B)) ||
    B.some((p) => pointIn(p, A)) ||
    edgesCross(A, B)
  )
}

// Lowercase, as the server compares them: "block 2" is taken by "Block 2"
const takenNames = (layout: Layout) =>
  new Set(layout.elements.map((e) => e.name.toLowerCase()))

// The next free name in a series: "T5" → "T6", "Stage" → "Stage 2"
function nextName(name: string, taken: Set<string>): string {
  const m = name.match(/^(.*?)(\d+)$/)
  for (let n = m ? Number(m[2]) + 1 : 2; ; n++) {
    const candidate = m ? m[1] + n : `${name} ${n}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

export const newId = () =>
  `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

// Copies of `originals` beside them, never on another section. Curved blocks
// first try to continue round their own ring. `crowded`: no free spot nearby.
export function duplicate(
  layout: Layout,
  originals: Element[],
): { copies: Element[]; crowded: boolean } {
  const outs = originals.map(outline)
  // Sections the originals already sit on (a table on a floor) aren't obstacles
  const obstacles = layout.elements
    .filter((e) => !outs.some((o) => overlaps(o, outline(e))))
    .map(outline)
    .concat(outs)
  const taken = takenNames(layout)
  const named = (el: Element): Element => {
    const name = nextName(el.name, taken)
    taken.add(name.toLowerCase())
    return { ...el, id: newId(), name }
  }

  const only = originals[0]
  if (originals.length === 1 && only.kind === 'rows' && only.shape === 'arc') {
    const span = only.a1 - only.a0
    for (const a0 of [only.a1 + 1.4, only.a0 - 1.4 - span]) {
      const copy = { ...only, a0: +a0.toFixed(2), a1: +(a0 + span).toFixed(2) }
      if (isFree([outline(copy)], obstacles))
        return { copies: [named(copy)], crowded: false }
    }
  }
  const tries = nearby(outs)
  const spot = firstFree(outs, obstacles, tries)
  const [dx, dy] = spot ?? tries[0]
  return {
    copies: originals.map((el) => named(translated(el, dx, dy))),
    crowded: !spot,
  }
}

// A section just added to `layout`: moved off any section it would sit on
// (`move`; a shape the admin drew stays where it was drawn) and given a name
// no other section has. `crowded`: no free spot nearby.
export function placeNew(
  layout: Layout,
  el: Element,
  move = true,
): { el: Element; crowded: boolean } {
  const taken = takenNames(layout)
  const name = taken.has(el.name.toLowerCase())
    ? nextName(el.name, taken)
    : el.name
  if (!move) return { el: { ...el, name }, crowded: false }
  const out = [outline(el)]
  const spot = firstFree(out, layout.elements.map(outline), [
    [0, 0],
    ...nearby(out),
  ])
  const [dx, dy] = spot ?? [0, 0]
  return { el: { ...translated(el, dx, dy), name }, crowded: !spot }
}

const isFree = (shapes: Point[][], obstacles: Point[][]) =>
  shapes.every((s) => obstacles.every((o) => !overlaps(s, o)))

// The first offset that puts `shapes` clear of every obstacle
function firstFree(
  shapes: Point[][],
  obstacles: Point[][],
  offsets: Point[],
): Point | undefined {
  return offsets.find(([dx, dy]) =>
    isFree(
      shapes.map((o) => o.map(([x, y]) => [x + dx, y + dy] as Point)),
      obstacles,
    ),
  )
}

// Offsets one, two … eight of the shapes' own sizes away, in eight directions
function nearby(shapes: Point[][]): Point[] {
  const [x0, y0, x1, y1] = bbox(shapes.flat())
  const gw = x1 - x0 + Math.max(4, (x1 - x0) * 0.12)
  const gh = y1 - y0 + Math.max(4, (y1 - y0) * 0.12)
  const tries: Point[] = []
  for (let k = 1; k <= 8; k++)
    tries.push(
      [gw * k, 0],
      [0, gh * k],
      [-gw * k, 0],
      [0, -gh * k],
      [gw * k, gh * k],
      [-gw * k, gh * k],
      [gw * k, -gh * k],
      [-gw * k, -gh * k],
    )
  return tries
}
