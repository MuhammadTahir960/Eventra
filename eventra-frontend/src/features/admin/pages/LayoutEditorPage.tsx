import { LazyVenueMap, MapNotice } from '@/features/seating/map/LazyVenueMap'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { UnsavedChanges } from '@/components/UnsavedChanges'
import { LoadingBlock } from '@/components/LoadingBlock'
import { SeatMessage } from '@/components/SeatMessage'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { useVenues } from '@/features/catalog/hooks'
import { useVenueLayout } from '@/features/seating/hooks'
import {
  bbox,
  duplicate,
  placeNew,
  isSection,
  newId,
  outline,
  placesIn,
  placesOf,
  rowLabel,
  rowsFromGeometry,
  sectionsOf,
  translated,
  type Element,
  type Layout,
  type Rows,
} from '@/features/seating/map/core'
import {
  MAX_CHAIRS,
  MAX_ROWS,
  MAX_SEATS_PER_ROW,
} from '@/features/seating/map/constants'
import type { EditorHooks, SectionLook } from '@/features/seating/map/VenueMap'
import { useSaveLayout } from '../api'
import { errorMessage, isNotFound } from '@/lib/api-client'
import { plural } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'
import { MAX_UNDO } from '../constants'

// How far an arrow key moves the selection, in map units (ten times with Shift)
const NUDGE: Record<string, [number, number]> = {
  arrowup: [0, -1],
  arrowdown: [0, 1],
  arrowleft: [-1, 0],
  arrowright: [1, 0],
}

// In the editor every section is plain sand: prices belong to events
const look = (): SectionLook => ({ fill: 'var(--sand-raised)' })

type Drawn = 'fill' | 'standing' | 'decor'
type Kind = 'arc' | 'grid' | 'table' | Drawn
const KIND_LABEL: Record<Kind, string> = {
  arc: 'Curved rows',
  grid: 'Straight rows',
  fill: 'Rows in a shape',
  table: 'Table',
  standing: 'Standing area',
  decor: 'Stage or decor',
}

// The settings each kind shows: [key, label, step]
type Field = [string, string, number]
const FIELDS: Record<Kind, Field[]> = {
  arc: [
    ['rowCount', 'Rows', 1],
    ['r', 'Inner radius', 1],
    ['rowGap', 'Row spacing', 0.1],
    ['seatGap', 'Seat spacing', 0.1],
    ['a0', 'Start angle °', 1],
    ['a1', 'End angle °', 1],
    ['ky', 'Squash (1 = circle)', 0.01],
  ],
  grid: [
    ['rowCount', 'Rows', 1],
    ['perRow', 'Seats per row', 1],
    ['rowGap', 'Row spacing', 0.5],
    ['seatGap', 'Seat spacing', 0.5],
    ['rot', 'Rotation °', 1],
  ],
  fill: [
    ['rowCount', 'Rows', 1],
    ['rowGap', 'Row spacing', 0.5],
    ['seatGap', 'Seat spacing', 0.5],
    ['edge', 'Front edge (corner)', 1],
  ],
  table: [
    ['chairs', 'Chairs', 1],
    ['r', 'Table radius', 0.5],
  ],
  standing: [['capacity', 'Capacity', 10]],
  decor: [],
}
const kindOf = (el: Element): Kind => (el.kind === 'rows' ? el.shape : el.kind)

const MOST: Record<string, number> = {
  rowCount: MAX_ROWS,
  perRow: MAX_SEATS_PER_ROW,
  chairs: MAX_CHAIRS,
}

function valueOf(el: Element, key: string): number | undefined {
  if (el.kind === 'rows' && key === 'rowCount') return el.rows.length
  if (el.kind === 'rows' && key === 'perRow') return el.rows[0]?.[1]
  const v = (el as unknown as Record<string, unknown>)[key]
  return typeof v === 'number' ? v : undefined
}

// A setting changed: whole numbers where they count things, and rows worked
// out again from the shape, so the saved counts always match it
function withSetting(el: Element, key: string, value: number): Element {
  const whole = ['rowCount', 'perRow', 'chairs', 'capacity', 'edge'].includes(
    key,
  )
  const v = whole
    ? Math.min(
        MOST[key] ?? Infinity,
        Math.max(key === 'edge' ? 0 : 1, Math.round(value)),
      )
    : value
  if (el.kind !== 'rows') return { ...el, [key]: v } as Element
  const next = {
    ...el,
    ...(['rowCount', 'perRow'].includes(key) ? {} : { [key]: v }),
  } as Rows
  if (next.shape === 'fill')
    next.edge = Math.min(next.edge, next.points.length - 1)
  const rowCount = key === 'rowCount' ? v : el.rows.length
  const perRow = key === 'perRow' ? v : el.rows[0]?.[1]
  return {
    ...next,
    rows: rowsFromGeometry(next, rowCount, perRow),
  }
}

// A setting's field shows what's typed while it has focus (an empty field,
// "1" on the way to "12"), applies every whole number typed, and shows the
// value kept (clamped) once it loses focus
function NumberSetting({
  value,
  step,
  onValue,
  onBlur,
}: {
  value: number | ''
  step: number
  onValue: (value: number) => void
  onBlur: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      type="number"
      step={step}
      className="tabular"
      placeholder="mixed"
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value)
        const v = Number.parseFloat(e.target.value)
        if (Number.isFinite(v)) onValue(v)
      }}
      onBlur={() => {
        setDraft(null)
        onBlur()
      }}
    />
  )
}

const center = (layout: Layout): [number, number] => {
  if (!layout.elements.length) return [500, 400]
  const [x0, y0, x1, y1] = bbox(layout.elements.flatMap(outline))
  return [(x0 + x1) / 2, (y0 + y1) / 2]
}

function newElement(
  kind: Kind,
  layout: Layout,
  points?: [number, number][],
): Element {
  const [x, y] = center(layout)
  const id = newId()
  if (kind === 'arc') {
    const el: Rows = {
      id,
      kind: 'rows',
      shape: 'arc',
      name: 'New curved block',
      rows: [],
      cx: x,
      cy: y - 120,
      r: 100,
      rowGap: 8,
      seatGap: 7,
      ky: 1,
      a0: 60,
      a1: 120,
    }
    return { ...el, rows: rowsFromGeometry(el, 10) }
  }
  if (kind === 'grid')
    return {
      id,
      kind: 'rows',
      shape: 'grid',
      name: 'New block',
      rows: Array.from({ length: 8 }, (_, i) => [rowLabel(i), 12]),
      x: x - 60,
      y: y - 40,
      rot: 0,
      rowGap: 11,
      seatGap: 10,
    }
  if (kind === 'table')
    return {
      id,
      kind: 'table',
      name: 'New table',
      cx: x,
      cy: y,
      r: 12,
      chairs: 6,
    }
  const pts = points ?? []
  if (kind === 'standing')
    return {
      id,
      kind: 'standing',
      name: 'New standing area',
      capacity: 300,
      points: pts,
    }
  if (kind === 'decor')
    return { id, kind: 'decor', name: 'Stage', style: 'stage', points: pts }
  const el: Rows = {
    id,
    kind: 'rows',
    shape: 'fill',
    name: 'New stand',
    rows: [],
    points: pts,
    edge: 0,
    rowGap: 8,
    seatGap: 6,
  }
  return { ...el, rows: rowsFromGeometry(el, 10) }
}

export function LayoutEditorPage() {
  const { id: venueId, layoutId } = useParams()
  const venue = useVenues().data?.byId.get(venueId ?? '')
  const detail = useVenueLayout(venueId, layoutId)
  usePageTitle(detail.data ? `Seat map: ${detail.data.name}` : 'Seat map')

  const [name, setName] = useState('')
  const [layout, setLayout] = useState<Layout>({ elements: [] })
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [drawing, setDrawing] = useState<Drawn | null>(null)
  const [showList, setShowList] = useState(false)
  const [dirty, setDirty] = useState(false)
  const saveLayout = useSaveLayout(venueId, layoutId)
  const saving = saveLayout.isPending
  const [message, setMessage] = useState<{
    tone: 'error' | 'success' | 'warning' | 'info'
    text: string
  } | null>(null)
  // The saved version this editor started from: a save is refused if
  // another admin saved in between
  const version = useRef('')
  const [history, setHistory] = useState<{ undo: Layout[]; redo: Layout[] }>({
    undo: [],
    redo: [],
  })

  // Load the saved layout once
  const loaded = useRef(false)
  useEffect(() => {
    if (!detail.data || loaded.current) return
    loaded.current = true
    setName(detail.data.name)
    setLayout(detail.data.layout)
    version.current = detail.data.updated_at
  }, [detail.data])

  // Every change goes through here, so undo sees it
  // The field being typed in: its keystrokes make one undo step, not one each
  const typing = useRef<string | null>(null)

  function change(next: Layout, keepSelection = true, field?: string) {
    // A notice is about the last action; the next edit clears it
    setMessage(null)
    if (!field || field !== typing.current)
      setHistory({ undo: [...history.undo, layout].slice(-MAX_UNDO), redo: [] })
    typing.current = field ?? null
    setLayout(next)
    setDirty(true)
    if (!keepSelection) setSelected(new Set())
  }
  function step(from: 'undo' | 'redo') {
    const target = history[from].at(-1)
    if (!target) return
    typing.current = null
    const to = from === 'undo' ? 'redo' : 'undo'
    setHistory({
      ...history,
      [from]: history[from].slice(0, -1),
      [to]: [...history[to], layout],
    } as typeof history)
    setLayout(target)
    setSelected(
      (current) =>
        new Set(
          [...current].filter((id) => target.elements.some((e) => e.id === id)),
        ),
    )
    setDirty(true)
  }

  const group = layout.elements.filter((e) => selected.has(e.id))
  const only = group.length === 1 ? group[0] : null
  const update = (
    ids: ReadonlySet<string>,
    fn: (el: Element) => Element,
    field?: string,
  ) =>
    change(
      { elements: layout.elements.map((e) => (ids.has(e.id) ? fn(e) : e)) },
      true,
      field,
    )
  const stopTyping = () => {
    typing.current = null
  }

  function dup() {
    if (!group.length) return
    const { copies, crowded } = duplicate(layout, group)
    const elements = [...layout.elements]
    for (const [i, original] of group.entries())
      elements.splice(elements.indexOf(original) + 1 + i, 0, copies[i])
    change({ elements })
    setSelected(new Set(copies.map((c) => c.id)))
    setMessage(
      crowded
        ? {
            tone: 'warning',
            text: 'No free space nearby, so the copy may overlap something. Drag it into place.',
          }
        : {
            tone: 'success',
            text:
              copies.length === 1
                ? `Duplicated as “${copies[0].name}”.`
                : `Duplicated ${copies.length} sections.`,
          },
    )
  }

  function removeSelection() {
    if (!group.length) return
    change(
      { elements: layout.elements.filter((e) => !selected.has(e.id)) },
      false,
    )
    setMessage({
      tone: 'success',
      text: `${group.length === 1 ? 'Section' : `${group.length} sections`} deleted. Press Ctrl+Z to undo.`,
    })
  }

  // A run of arrow keys makes one undo step, like typing in a field
  function nudge(dx: number, dy: number) {
    update(
      selected,
      (el) => translated(el, dx, dy),
      `move ${[...selected].join()}`,
    )
  }

  // Keyboard shortcuts, never while typing in a field. The listener reads
  // the newest handlers, so it is added once
  const keys = useRef({
    dup,
    step,
    nudge,
    removeSelection,
    any: selected.size > 0,
  })
  useEffect(() => {
    keys.current = {
      dup,
      step,
      nudge,
      removeSelection,
      any: selected.size > 0,
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The question about unsaved changes is open
      if ((e.target as HTMLElement).closest?.('[role=alertdialog]')) return
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(
        (e.target as HTMLElement).tagName,
      )
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      const k = keys.current
      const move = NUDGE[key]
      if (e.key === 'Escape') {
        setDrawing(null)
        setSelected(new Set())
      } else if (mod && key === 'd' && k.any) {
        e.preventDefault()
        k.dup()
      } else if (mod && !typing && (key === 'z' || key === 'y')) {
        e.preventDefault()
        k.step(e.shiftKey || key === 'y' ? 'redo' : 'undo')
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        k.any &&
        !typing
      ) {
        e.preventDefault()
        k.removeSelection()
      } else if (move && k.any && !typing && !mod) {
        e.preventDefault()
        // Or the map underneath would scroll too
        e.stopPropagation()
        const by = e.shiftKey ? 10 : 1
        k.nudge(move[0] * by, move[1] * by)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const editor: EditorHooks = {
    selected,
    onSelect: (id, additive) =>
      setSelected((current) => {
        if (!id) return current.size ? new Set() : current
        if (!additive) return new Set([id])
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    onMove: (dx, dy) => update(selected, (el) => translated(el, dx, dy)),
    onReshape: (id, points) =>
      update(new Set([id]), (el) => {
        if (!('points' in el)) return el
        const moved = { ...el, points } as Element
        return moved.kind === 'rows'
          ? withSetting(moved, 'rowCount', moved.rows.length)
          : moved
      }),
    onDrawn: drawing
      ? (points) => {
          // Drawn where the admin wants it: only its name is made unique
          const { el } = placeNew(
            layout,
            newElement(drawing, layout, points),
            false,
          )
          setDrawing(null)
          setMessage(null)
          change({ elements: [...layout.elements, el] })
          setSelected(new Set([el.id]))
        }
      : null,
  }

  function add(kind: Kind) {
    if (kind === 'fill' || kind === 'standing' || kind === 'decor') {
      setSelected(new Set())
      setDrawing(kind)
      setMessage({
        tone: 'info',
        text: 'Click to place each corner. Click the first corner to finish.',
      })
      return
    }
    const { el, crowded } = placeNew(layout, newElement(kind, layout))
    change({ elements: [...layout.elements, el] })
    setSelected(new Set([el.id]))
    if (crowded)
      setMessage({
        tone: 'warning',
        text: 'No free space nearby, so it sits on other sections. Drag it clear.',
      })
  }

  async function save() {
    if (!isUuid(venueId) || !isUuid(layoutId)) return
    setMessage(null)
    // Before the save, not after it: a change made meanwhile is unsaved again
    setDirty(false)
    try {
      const saved = await saveLayout.mutateAsync({
        name: name.trim(),
        layout,
        version: version.current,
      })
      version.current = saved.updated_at
      setMessage({
        tone: 'success',
        text: 'Saved. Events created from now on use this version.',
      })
    } catch (caught) {
      setDirty(true)
      setMessage({
        tone: 'error',
        text: errorMessage(caught, 'The seat map could not be saved.'),
      })
    }
  }

  if (!isUuid(venueId) || !isUuid(layoutId) || isNotFound(detail.error))
    return (
      <SeatMessage
        sign="404"
        title="No such"
        turn="seat map."
        body="It may have been deleted, or the link is wrong."
        actions={
          <ButtonLink size="lg" to="/admin/venues">
            Back to venues
          </ButtonLink>
        }
      />
    )
  if (failedToLoad(detail))
    return (
      <LoadError query={detail}>
        {' '}
        <Link to={`/admin/venues/${venueId}?step=seats`} className="link">
          Back to seat maps
        </Link>
      </LoadError>
    )
  if (detail.isPending)
    return <LoadingBlock label="Loading seat map" className="h-96" />

  const sections = sectionsOf(layout)
  const seated = placesOf(sections.filter((e) => e.kind !== 'standing'))
  const standing = placesOf(sections.filter((e) => e.kind === 'standing'))
  const capacity = venue?.capacity ?? 0
  const fields = only
    ? FIELDS[kindOf(only)]
    : new Set(group.map(kindOf)).size === 1 && group.length
      ? FIELDS[kindOf(group[0])]
      : []

  return (
    <div className="flex min-h-[calc(var(--app-height)-4rem)] flex-col gap-4">
      <UnsavedChanges when={dirty || saving} />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <Link
            to={`/admin/venues/${venueId}?step=seats`}
            className="link text-sm"
          >
            {venue?.name ?? 'Venue'}
          </Link>
          <Input
            aria-label="Seat map name"
            value={name}
            maxLength={100}
            onChange={(e) => {
              setName(e.target.value)
              setDirty(true)
            }}
            className="h-11 w-60 font-display text-xl"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dirty && (
            <span className="text-caption text-muted-foreground">
              Unsaved changes
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={!history.undo.length}
            onClick={() => step('undo')}
            title="Ctrl+Z"
          >
            Undo
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!history.redo.length}
            onClick={() => step('redo')}
            title="Ctrl+Shift+Z"
          >
            Redo
          </Button>
          <Button
            variant="primary"
            disabled={saving || !dirty}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Save seat map'}
          </Button>
        </div>
      </header>
      <p className="text-sm text-muted-foreground lg:hidden">
        The seat map editor needs a wider screen.
      </p>

      <div className="panel relative isolate min-h-[620px] flex-1 overflow-hidden p-0 max-lg:hidden">
        <LazyVenueMap
          layout={layout}
          label={`Seat map editor: ${name}`}
          look={look}
          editor={editor}
          fitKey={layoutId}
          inset={{ left: 190 }}
          className="absolute inset-0 rounded-none"
        />
        {message && <MapNotice tone={message.tone}>{message.text}</MapNotice>}

        <div className="panel absolute top-4 left-4 z-[600] flex w-44 flex-col gap-1.5 p-2.5">
          <h2 className="px-1.5 pt-1 text-caption font-semibold text-muted-foreground">
            Add
          </h2>
          {(Object.keys(KIND_LABEL) as Kind[]).map((kind) => (
            <Button
              key={kind}
              variant="outline"
              size="sm"
              aria-pressed={drawing === kind}
              className={cn(
                'justify-start',
                drawing === kind && 'bg-flame-tint',
              )}
              onClick={() => (drawing === kind ? setDrawing(null) : add(kind))}
            >
              {KIND_LABEL[kind]}
            </Button>
          ))}
        </div>

        {group.length > 0 && (
          <aside
            aria-label="Selected"
            className="panel absolute top-4 right-4 z-[600] flex max-h-[calc(100%-2rem)] w-80 flex-col gap-3 overflow-y-auto p-4"
          >
            {only ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-xl">{only.name}</h2>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-caption font-semibold">
                    {KIND_LABEL[kindOf(only)]}
                  </span>
                </div>
                <label className="flex flex-col gap-1.5 text-caption font-semibold">
                  {isSection(only) ? 'Section name' : 'Name'}
                  <Input
                    value={only.name}
                    maxLength={50}
                    onBlur={stopTyping}
                    onChange={(e) =>
                      update(
                        selected,
                        (el) => ({ ...el, name: e.target.value }),
                        `name ${only.id}`,
                      )
                    }
                  />
                </label>
                {only.kind === 'decor' && (
                  <label className="flex flex-col gap-1.5 text-caption font-semibold">
                    Type
                    <NativeSelect
                      value={only.style}
                      onChange={(e) =>
                        update(
                          selected,
                          (el) => ({ ...el, style: e.target.value }) as Element,
                        )
                      }
                    >
                      <option value="stage">Stage</option>
                      <option value="pitch">Pitch or court</option>
                      <option value="other">Other</option>
                    </NativeSelect>
                  </label>
                )}
              </>
            ) : (
              <p className="m-0 text-sm">
                {group.length} sections selected.{' '}
                {fields.length
                  ? 'A value you change applies to all of them.'
                  : 'Pick sections of one kind to edit their settings together.'}
              </p>
            )}
            {fields.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5">
                {fields.map(([key, label, stepBy]) => {
                  const values = new Set(group.map((el) => valueOf(el, key)))
                  return (
                    <label
                      key={key}
                      className="flex flex-col gap-1.5 text-caption font-semibold"
                    >
                      {label}
                      <NumberSetting
                        step={stepBy}
                        value={
                          values.size === 1
                            ? (valueOf(group[0], key) ?? '')
                            : ''
                        }
                        onValue={(v) =>
                          update(
                            selected,
                            (el) => withSetting(el, key, v),
                            `${key} ${[...selected].join()}`,
                          )
                        }
                        onBlur={stopTyping}
                      />
                    </label>
                  )
                })}
              </div>
            )}
            {only && isSection(only) && (
              <p className="m-0 text-sm text-muted-foreground">
                {only.kind === 'rows'
                  ? `${placesIn(only).toLocaleString()} seats in rows ${only.rows[0]?.[0] ?? ''} to ${only.rows.at(-1)?.[0] ?? ''}.`
                  : only.kind === 'table'
                    ? `${only.chairs} chairs.`
                    : `${only.capacity.toLocaleString()} standing, sold by quantity.`}
                {' Move it with the arrow keys or by dragging.'}
                {'points' in only && ' Drag the corners to reshape it.'}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={dup} title="Ctrl+D">
                {group.length > 1 ? 'Duplicate all' : 'Duplicate'}
              </Button>
              <Button variant="destructive" size="sm" onClick={removeSelection}>
                {group.length > 1
                  ? `Delete ${group.length} sections`
                  : 'Delete'}
              </Button>
            </div>
          </aside>
        )}

        <div className="panel absolute bottom-4 left-4 z-[600] flex max-w-[60%] flex-col gap-2 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="font-semibold">
              {plural(sections.length, 'section')}
            </span>
            <button
              type="button"
              className="link text-sm"
              aria-expanded={showList}
              onClick={() => setShowList(!showList)}
            >
              {showList ? 'Hide the list' : 'Show the list'}
            </button>
            <span
              className={cn(
                'tabular text-sm',
                seated + standing > capacity
                  ? 'text-danger'
                  : 'text-muted-foreground',
              )}
            >
              {seated.toLocaleString()} seats · {standing.toLocaleString()}{' '}
              standing · {(seated + standing).toLocaleString()} of{' '}
              {capacity.toLocaleString()}
            </span>
          </div>
          {showList && (
            <ul className="flex max-h-60 flex-col overflow-y-auto">
              {layout.elements.map((el) => (
                <li key={el.id}>
                  <button
                    type="button"
                    aria-pressed={selected.has(el.id)}
                    onClick={(e) =>
                      editor?.onSelect(
                        el.id,
                        e.shiftKey || e.ctrlKey || e.metaKey,
                      )
                    }
                    className={cn(
                      'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-sm',
                      selected.has(el.id) ? 'bg-flame-tint' : 'hover:bg-muted',
                    )}
                  >
                    <span className="font-semibold">{el.name}</span>
                    <span className="tabular text-muted-foreground">
                      {isSection(el) ? placesIn(el).toLocaleString() : 'decor'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
