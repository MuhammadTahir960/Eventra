import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import type { Venue } from '@/features/catalog/types'
import { seatingApi } from '@/features/seating/api'
import { useVenueLayouts } from '@/features/seating/hooks'
import {
  placesOf,
  rowLabel,
  sectionsOf,
  type Layout,
} from '@/features/seating/map/core'
import { TEMPLATES } from '@/features/seating/map/templates'
import { errorMessage, firstFieldErrors } from '@/lib/api-client'

// A layout needs one section to save, so "blank" is one small block to
// reshape (10 seats, so it fits small rooms too)
const BLANK: Layout = {
  elements: [
    {
      id: 'e1',
      kind: 'rows',
      shape: 'grid',
      name: 'Block 1',
      rows: Array.from({ length: 2 }, (_, i) => [rowLabel(i), 5]),
      x: 400,
      y: 300,
      rot: 0,
      rowGap: 12,
      seatGap: 10,
    },
  ],
}
const GROUPS = ['Stadiums and sport', 'Arenas, halls and rooms'] as const
// How many places each template has, so the list can say which fit a venue
const TEMPLATE_PLACES = Object.fromEntries(
  Object.entries(TEMPLATES).map(([key, t]) => [
    key,
    placesOf(sectionsOf(t.build())),
  ]),
)

// A venue's seat maps: one per kind of event it holds ("Concert", "Qawwali")
export function VenueLayouts({ venue }: { venue: Venue }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const layouts = useVenueLayouts(venue.id)
  const [name, setName] = useState('')
  const [from, setFrom] = useState('blank')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(
    null,
  )

  const editorUrl = (id: string) => `/admin/venues/${venue.id}/layouts/${id}`
  const refresh = () =>
    client.invalidateQueries({ queryKey: ['venues', venue.id, 'layouts'] })

  async function create(layoutName: string, layout: Layout) {
    setBusy(true)
    setFailure('')
    try {
      const created = await seatingApi.createLayout(
        venue.id,
        layoutName,
        layout,
      )
      await refresh()
      navigate(editorUrl(created.id))
    } catch (caught) {
      const fields = firstFieldErrors(caught)
      setErrors(fields)
      // A field's error shows under that field, so only the rest go up here
      if (Object.keys(fields).length === 0)
        setFailure(errorMessage(caught, 'The seat map could not be created.'))
    } finally {
      setBusy(false)
    }
  }

  function handleCreate(event: FormEvent) {
    event.preventDefault()
    if (name.trim().length < 2)
      return setErrors({ name: 'Give the seat map a name.' })
    setErrors({})
    void create(name.trim(), from === 'blank' ? BLANK : TEMPLATES[from].build())
  }

  async function copy(id: string, original: string) {
    const detail = await seatingApi.getLayout(venue.id, id)
    void create(`${original} (copy)`.slice(0, 100), detail.layout)
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    try {
      await seatingApi.deleteLayout(venue.id, deleting.id)
      setDeleting(null)
      await refresh()
    } catch (caught) {
      setFailure(errorMessage(caught, 'The seat map could not be deleted.'))
      setDeleting(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted-foreground">
        One seat map per kind of event this venue holds, such as a concert or a
        qawwali. An event keeps its own copy of the map it was created with, so
        your edits only reach events created afterwards.
      </p>
      {failure && <Notice tone="error">{failure}</Notice>}
      {layouts.isError && <Notice tone="error">{layouts.error.message}</Notice>}
      {layouts.data?.length === 0 && (
        <Notice>
          This venue has no seat map yet, so it can’t hold events.
        </Notice>
      )}
      {layouts.data && layouts.data.length > 0 && (
        <ul className="panel flex flex-col px-5">
          {layouts.data.map((layout) => (
            <li
              key={layout.id}
              className="flex flex-wrap items-center gap-3 border-b border-border py-3 last:border-b-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{layout.name}</span>
                <span className="tabular block text-[13px] text-muted-foreground">
                  {layout.seat_total.toLocaleString()} places
                </span>
              </span>
              <ButtonLink variant="outline" size="sm" to={editorUrl(layout.id)}>
                Open the editor
              </ButtonLink>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void copy(layout.id, layout.name)}
              >
                Copy
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() =>
                  setDeleting({ id: layout.id, name: layout.name })
                }
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form
        onSubmit={handleCreate}
        noValidate
        className="panel flex flex-col gap-4 p-5"
      >
        <h3 className="text-[19px] font-semibold">New seat map</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="layout-name"
            label="Name"
            hint="For example Concert, Qawwali or Fight night."
            error={errors.name}
          >
            {(control) => (
              <Input
                {...control}
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </FormField>
          <FormField id="layout-from" label="Start from" error={errors.layout}>
            {(control) => (
              <NativeSelect
                {...control}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              >
                <option value="blank">One block to reshape</option>
                {GROUPS.map((group) => (
                  <optgroup key={group} label={group}>
                    {Object.entries(TEMPLATES)
                      .filter(([, t]) => t.group === group)
                      .map(([key, t]) => {
                        const places = TEMPLATE_PLACES[key]
                        const tooBig = places > venue.capacity
                        return (
                          <option key={key} value={key} disabled={tooBig}>
                            {t.label} · {places.toLocaleString()} places
                            {tooBig && ' (more than this venue holds)'}
                          </option>
                        )
                      })}
                  </optgroup>
                ))}
              </NativeSelect>
            )}
          </FormField>
        </div>
        <Button
          type="submit"
          variant="outline"
          className="self-start"
          disabled={busy}
        >
          {busy ? 'Creating…' : 'Create and open the editor'}
        </Button>
      </form>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'this seat map'}?`}
        description="Events already created from it keep their own copy. New events can't use it."
        confirmLabel="Delete seat map"
        destructive
        pending={busy}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
