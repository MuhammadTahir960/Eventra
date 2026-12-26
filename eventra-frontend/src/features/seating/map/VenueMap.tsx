import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import {
  anchorOf,
  isSection,
  sectionsOf,
  outline,
  seatPlaces,
  translated,
  type Element,
  type Layout,
  type SeatPlace,
  type Section,
} from './core'
import { CELL, MIN_SEAT_PX, PICK_SEAT_PX, PALETTE } from './constants'

// How a section is drawn. Colours may be CSS variables; they're resolved
// against the map's own element, so the page's tokens apply.
export interface SectionLook {
  fill: string
  // Dashed outline: no price yet, or not on sale
  dashed?: boolean
  // Hatched: closed for this event
  hatched?: boolean
  // A thick ink outline: the section the user is working on
  outlined?: boolean
  // Share of its places still free (0 to 1): its colour is as strong as that,
  // and fades once its seats are drawn, so the seats carry the colour
  left?: number
}

export interface EditorHooks {
  selected: ReadonlySet<string>
  onSelect: (id: string | null, additive: boolean) => void
  // A drag of the move handle ended: the selection moved by (dx, dy)
  onMove: (dx: number, dy: number) => void
  // Corners of a standing area, decor or filled shape were dragged
  onReshape: (id: string, points: [number, number][]) => void
  // Set while the admin is drawing a new shape; called with its corners
  onDrawn: ((points: [number, number][]) => void) | null
}

interface Props {
  layout: Layout
  label: string
  look: (el: Section) => SectionLook
  // A seat's colour; null draws a hollow ring (not for sale). Without it,
  // seats are drawn muted (the editor and previews).
  seatColor?: (seat: SeatPlace) => string | null
  // Seats ringed in ink: the buyer's own (flame seats)
  ringed?: ReadonlySet<string>
  // Rows and tables zoom in on click, then a click picks a seat
  pickSeats?: boolean
  onSection?: (el: Section) => void
  onSeat?: (seat: SeatPlace) => void
  // A line of text for the section under the pointer
  describe?: (el: Section) => string
  editor?: EditorHooks
  // Change it to refit the view (a different layout); edits keep the view
  fitKey?: string
  // Screen pixels at the edges kept clear when fitting, for floating panels
  inset?: { top?: number; right?: number; bottom?: number; left?: number }
  className?: string
}

const ll = (x: number, y: number) => L.latLng(-y, x)
const xy = (p: L.LatLng): [number, number] => [
  +p.lng.toFixed(1),
  +(-p.lat).toFixed(1),
]

// Text, never HTML, for anything that came from a layout
function textNode(text: string): HTMLElement {
  const span = document.createElement('span')
  span.textContent = text
  return span
}

export default function VenueMap(props: Props) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  // Event handlers read the newest props without redrawing the map
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })
  const [hover, setHover] = useState('')
  // Bumped when the map is ready, so the drawing effect runs once it is
  const [ready, setReady] = useState(0)

  // ---- the map itself: made once ----
  useEffect(() => {
    if (!box.current) return
    const m = L.map(box.current, {
      crs: L.CRS.Simple,
      minZoom: -4,
      maxZoom: 6,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      attributionControl: false,
      zoomControl: false,
      // Shift-click selects several sections in the editor
      boxZoom: false,
    })
    m.setView(ll(500, 400), 0)
    // Seats sit above the section shapes; clicks pass through to the shape
    // under them, which then finds the nearest seat
    const seatsPane = m.createPane('seats')
    seatsPane.style.zIndex = '450'
    seatsPane.style.pointerEvents = 'none'
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    map.current = m
    // The map's box can change size without the window doing so (a card
    // fitting it to the room left), and Leaflet only watches the window
    const resized = new ResizeObserver(() => m.invalidateSize())
    resized.observe(box.current)
    setReady((n) => n + 1)
    return () => {
      resized.disconnect()
      m.remove()
      map.current = null
    }
  }, [])

  // ---- everything drawn on it ----
  const { layout, look, seatColor, ringed, editor, pickSeats, fitKey } = props
  // Seat positions depend on the layout alone, so live updates don't redo them
  const { owner, radius, near, biggest } = useMemo(() => {
    // Seats, and a spatial grid so a tile only looks at seats near it
    const owner = new Map<string, Section>()
    const radius = new Map<string, number>()
    const grid = new Map<string, SeatPlace[]>()
    for (const sec of sectionsOf(layout)) {
      const places = seatPlaces(sec)
      radius.set(sec.id, places[0]?.r ?? 0)
      for (const s of places) {
        owner.set(s.key, sec)
        const k = `${Math.floor(s.x / CELL)},${Math.floor(s.y / CELL)}`
        const cell = grid.get(k)
        if (cell) cell.push(s)
        else grid.set(k, [s])
      }
    }
    const near = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      fn: (s: SeatPlace) => void,
    ) => {
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
        for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++)
          for (const s of grid.get(`${gx},${gy}`) ?? [])
            if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) fn(s)
    }
    // The biggest seat: below the size a seat is drawn at, a tile has none
    const biggest = Math.max(0, ...radius.values())
    return { owner, radius, near, biggest }
  }, [layout])
  // Restyles the shapes and redraws the seats; set by the drawing effect
  const refresh = useRef<(() => void) | null>(null)
  // The colours the map was last drawn with, so a refresh isn't doubled
  const drawnWith = useRef<unknown[]>([])
  useEffect(() => {
    const m = map.current
    const el = box.current
    if (!m || !el) return
    const css = getComputedStyle(el)
    const resolve = (c: string) =>
      c.startsWith('var(')
        ? css.getPropertyValue(c.slice(4, -1)).trim() || c
        : c
    const palette = Object.fromEntries(
      Object.entries(PALETTE).map(([k, v]) => [k, resolve(v)]),
    ) as Record<keyof typeof PALETTE, string>

    const drawTile = (canvas: HTMLCanvasElement, coords: L.Coords) => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = canvas.width / 256
      const scale = 2 ** coords.z
      const ox = coords.x * 256
      const oy = coords.y * 256
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, 256, 256)
      if (biggest * scale < MIN_SEAT_PX) return
      const byColor = new Map<string, SeatPlace[]>()
      const hollow: SeatPlace[] = []
      const rings: SeatPlace[] = []
      // A seat whose centre is in a neighbouring tile can still reach into
      // this one by its radius (plus its ring)
      const pad = 8 + biggest * scale
      near(
        (ox - pad) / scale,
        (oy - pad) / scale,
        (ox + 256 + pad) / scale,
        (oy + 256 + pad) / scale,
        (s) => {
          if (s.r * scale < MIN_SEAT_PX) return
          const { seatColor } = latest.current
          const c = seatColor ? seatColor(s) : palette.seat
          if (c === null) hollow.push(s)
          else {
            const color = resolve(c)
            const list = byColor.get(color)
            if (list) list.push(s)
            else byColor.set(color, [s])
          }
          if (latest.current.ringed?.has(s.key)) rings.push(s)
        },
      )
      const dot = (s: SeatPlace, r: number) => {
        const x = s.x * scale - ox
        const y = s.y * scale - oy
        ctx.moveTo(x + r, y)
        ctx.arc(x, y, r, 0, Math.PI * 2)
      }
      for (const [color, list] of byColor) {
        ctx.fillStyle = color
        ctx.beginPath()
        for (const s of list) dot(s, s.r * scale)
        ctx.fill()
      }
      ctx.strokeStyle = palette.line
      ctx.lineWidth = 1
      ctx.beginPath()
      for (const s of hollow) dot(s, s.r * scale * 0.8)
      ctx.stroke()
      ctx.strokeStyle = palette.ink
      ctx.lineWidth = 2
      for (const s of rings) {
        ctx.beginPath()
        dot(s, s.r * scale + 2)
        ctx.stroke()
      }
    }
    const SeatLayer = L.GridLayer.extend({
      createTile(coords: L.Coords) {
        const tile = L.DomUtil.create('canvas') as HTMLCanvasElement
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        tile.width = tile.height = 256 * dpr
        drawTile(tile, coords)
        return tile
      },
    })
    const seatLayer: L.GridLayer = new (
      SeatLayer as unknown as new (options: L.GridLayerOptions) => L.GridLayer
    )({
      pane: 'seats',
      // A grid layer draws nothing outside its own zoom range (0 to 18 by
      // default): give it the map's, so seats show on a zoomed-out stadium
      minZoom: m.getMinZoom(),
      maxZoom: m.getMaxZoom(),
    })

    const added: L.Layer[] = []
    // Tiles are drawn at the whole zoom nearest the map's, so a seat shows
    // when its radius at that zoom is big enough
    const tileZoom = () => Math.round(m.getZoom())
    const seatsShown = (sec: Section) =>
      (radius.get(sec.id) ?? 0) * 2 ** tileZoom() >= MIN_SEAT_PX
    const canPick = (sec: Section) =>
      (radius.get(sec.id) ?? 0) * 2 ** m.getZoom() >= PICK_SEAT_PX

    const styleOf = (item: Element): L.PathOptions => {
      if (!isSection(item))
        return {
          color: palette.line,
          weight: 1,
          fillOpacity: 1,
          fillColor: item.style === 'pitch' ? palette.pitch : palette.decor,
        }
      const s = latest.current.look(item)
      const chosen = editor?.selected.has(item.id) || s.outlined
      if (s.left !== undefined) {
        const standing = item.kind === 'standing'
        return {
          color: chosen
            ? palette.ink
            : standing
              ? resolve(s.fill)
              : palette.line,
          weight: chosen ? 2.5 : standing ? 1.5 : 1,
          dashArray: standing || s.dashed ? '6 4' : undefined,
          fillColor: resolve(s.fill),
          fillOpacity: standing
            ? 0.15 + 0.45 * s.left
            : seatsShown(item)
              ? 0.05
              : 0.2 + 0.65 * s.left,
        }
      }
      return {
        color: chosen ? palette.ink : palette.line,
        weight: chosen ? 2.5 : 1,
        dashArray: s.dashed ? '6 4' : undefined,
        fillColor: s.hatched ? palette.closed : resolve(s.fill),
        fillOpacity: 1,
      }
    }

    const polys = new Map<string, L.Polygon>()
    for (const item of layout.elements) {
      const poly = L.polygon(
        outline(item).map(([x, y]) => ll(x, y)),
        {
          ...styleOf(item),
          // While a shape is being drawn, every click is one of its corners
          interactive: editor ? !editor.onDrawn : isSection(item),
          bubblingMouseEvents: false,
        },
      ).addTo(m)
      polys.set(item.id, poly)
      added.push(poly)
      if (
        item.kind !== 'table' &&
        !(item.kind === 'decor' && item.label === false)
      )
        poly.bindTooltip(textNode(item.name), {
          permanent: true,
          direction: 'center',
          className: 'venue-map-label',
          interactive: false,
        })
      if (item.kind === 'table') {
        const disc = L.circle(ll(item.cx, item.cy), {
          radius: item.r,
          color: palette.line,
          weight: 1,
          fillColor: palette.decor,
          fillOpacity: 1,
          interactive: false,
        }).addTo(m)
        added.push(disc)
      }
      poly.on('click', (e: L.LeafletMouseEvent) => {
        const p = latest.current
        const oe = e.originalEvent
        if (p.editor) {
          p.editor.onSelect(item.id, oe.shiftKey || oe.ctrlKey || oe.metaKey)
          return
        }
        if (!isSection(item)) return
        if (pickSeats && item.kind !== 'standing' && p.onSeat) {
          if (!canPick(item)) {
            m.flyToBounds(poly.getBounds(), {
              padding: [30, 30],
              duration: 0.6,
            })
            return
          }
          const [x, y] = xy(e.latlng)
          const reach = Math.max(
            (radius.get(item.id) ?? 0) * 1.5,
            7 / 2 ** m.getZoom(),
          )
          const best = { seat: null as SeatPlace | null, d: Infinity }
          near(x - reach, y - reach, x + reach, y + reach, (s) => {
            const d = Math.hypot(s.x - x, s.y - y)
            if (owner.get(s.key) === item && d < best.d && d <= reach)
              Object.assign(best, { seat: s, d })
          })
          if (best.seat) p.onSeat(best.seat)
          return
        }
        p.onSection?.(item)
      })
      poly.on('mouseover', () => {
        const d = latest.current.describe
        if (d && isSection(item)) setHover(d(item))
      })
      poly.on('mouseout', () => setHover(''))
    }
    // Closed sections are hatched: an SVG pattern in the map's own drawing
    const svg = m.getPanes().overlayPane.querySelector('svg')
    if (svg && !svg.querySelector('#venue-map-hatch')) {
      const ns = 'http://www.w3.org/2000/svg'
      const defs = document.createElementNS(ns, 'defs')
      const pattern = document.createElementNS(ns, 'pattern')
      for (const [k, v] of Object.entries({
        id: 'venue-map-hatch',
        width: '8',
        height: '8',
        patternUnits: 'userSpaceOnUse',
        patternTransform: 'rotate(45)',
      }))
        pattern.setAttribute(k, v)
      const bg = document.createElementNS(ns, 'rect')
      bg.setAttribute('width', '8')
      bg.setAttribute('height', '8')
      bg.setAttribute('fill', palette.closed)
      const stripe = document.createElementNS(ns, 'line')
      for (const [k, v] of Object.entries({
        x1: '0',
        y1: '0',
        x2: '0',
        y2: '8',
        stroke: palette.line,
        'stroke-width': '3',
      }))
        stripe.setAttribute(k, v)
      pattern.append(bg, stripe)
      defs.append(pattern)
      svg.prepend(defs)
    }
    const hatch = () => {
      for (const item of layout.elements)
        if (isSection(item) && latest.current.look(item).hatched)
          polys
            .get(item.id)
            ?.getElement()
            ?.setAttribute('fill', 'url(#venue-map-hatch)')
    }
    seatLayer.addTo(m)
    added.push(seatLayer)

    // Hide names that don't fit their section at this zoom
    const fitLabels = () => {
      for (const item of layout.elements) {
        const poly = polys.get(item.id)
        const tip = poly?.getTooltip()
        if (!poly || !tip) continue
        const b = poly.getBounds()
        const w =
          m.latLngToContainerPoint(b.getNorthEast()).x -
          m.latLngToContainerPoint(b.getSouthWest()).x
        tip.setOpacity(w > item.name.length * 6.5 ? 1 : 0)
        poly.setStyle(styleOf(item))
      }
      hatch()
    }
    m.on('zoomend', fitLabels)
    fitLabels()
    refresh.current = () => {
      fitLabels()
      seatLayer.redraw()
    }
    drawnWith.current = [
      latest.current.look,
      latest.current.seatColor,
      latest.current.ringed,
    ]

    // ---- editor: the move handle, corner editing and drawing ----
    let cancelled = false
    if (editor) {
      // A click on empty map clears the selection, but not while drawing:
      // those clicks are the new shape's corners
      m.on('click', () => {
        const hooks = latest.current.editor
        if (hooks && !hooks.onDrawn) hooks.onSelect(null, false)
      })
      const group = layout.elements.filter((e) => editor.selected.has(e.id))
      if (group.length) {
        const pts = group.map(anchorOf)
        const ax = pts.reduce((a, p) => a + p[0], 0) / pts.length
        const ay = pts.reduce((a, p) => a + p[1], 0) / pts.length
        const handle = L.marker(ll(ax, ay), {
          draggable: true,
          keyboard: false,
          title: 'Drag to move',
          icon: L.divIcon({
            className: 'venue-map-handle',
            iconSize: [18, 18],
          }),
        }).addTo(m)
        added.push(handle)
        handle.on('drag', () => {
          const [hx, hy] = xy(handle.getLatLng())
          for (const item of group)
            polys
              .get(item.id)
              ?.setLatLngs(
                outline(translated(item, hx - ax, hy - ay)).map(([x, y]) =>
                  ll(x, y),
                ),
              )
        })
        handle.on('dragend', () => {
          const [hx, hy] = xy(handle.getLatLng())
          latest.current.editor?.onMove(hx - ax, hy - ay)
        })
      }
      // Geoman only loads in the editor
      void import('./geoman').then(({ enableCorners, drawShape }) => {
        if (cancelled) return
        const only = group.length === 1 ? group[0] : null
        if (only && 'points' in only) {
          const poly = polys.get(only.id)
          if (poly)
            enableCorners(poly, (latlngs) =>
              latest.current.editor?.onReshape(only.id, latlngs.map(xy)),
            )
        }
        if (editor.onDrawn)
          drawShape(m, (latlngs) =>
            latest.current.editor?.onDrawn?.(latlngs.map(xy)),
          )
      })
    }

    return () => {
      cancelled = true
      refresh.current = null
      m.off('zoomend', fitLabels)
      m.off('click')
      if (editor)
        void import('./geoman').then(({ stopDrawing }) => stopDrawing(m))
      for (const layer of added) layer.remove()
    }
    // Colours are read through `latest`; the effect below redraws them
  }, [ready, layout, editor, pickSeats, owner, radius, near, biggest])

  // A live update changes only colours: restyle and redraw, keep the rest
  useEffect(() => {
    const now = [look, seatColor, ringed]
    if (now.every((v, i) => v === drawnWith.current[i])) return
    drawnWith.current = now
    refresh.current?.()
  }, [look, seatColor, ringed])

  // ---- fit the whole layout when a different one is shown ----
  useEffect(() => {
    const m = map.current
    if (!m || !layout.elements.length) return
    const bounds = L.latLngBounds(
      layout.elements.flatMap((e) => outline(e).map(([x, y]) => ll(x, y))),
    )
    const { top = 0, right = 0, bottom = 0, left = 0 } = props.inset ?? {}
    m.fitBounds(bounds, {
      paddingTopLeft: [24 + left, 24 + top],
      paddingBottomRight: [24 + right, 24 + bottom],
      animate: false,
    })
    // Reads the layout only when the key changes, so edits keep the view
  }, [ready, fitKey]) // oxlint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      className={cn(
        'venue-map relative isolate overflow-hidden rounded-2xl bg-muted',
        props.className,
      )}
    >
      <div
        ref={box}
        role="application"
        aria-label={props.label}
        className="absolute inset-0"
      />
      {hover && (
        <p
          role="status"
          style={{ marginTop: props.inset?.top }}
          className="pointer-events-none absolute top-3 left-3 z-[500] m-0 rounded-full bg-card px-3 py-1.5 text-caption font-semibold shadow-(--card-shadow)"
        >
          {hover}
        </p>
      )}
    </div>
  )
}
