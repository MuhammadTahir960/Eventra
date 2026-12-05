import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { Steps } from '@/components/Steps'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { CountrySelect } from '@/features/catalog/CountrySelect'
import { useCountries, useVenues } from '@/features/catalog/hooks'
import type { Venue } from '@/features/catalog/types'
import { VenueMapPreview } from '@/features/seating/components/VenueMapPreview'
import { useVenueTemplate } from '@/features/seating/hooks'
import type { LayoutSeatInput } from '@/features/seating/layout/layout'
import { apiFetch, errorMessage, firstFieldErrors } from '@/lib/api-client'
import { countryName } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import {
  buildTemplate,
  parseRowLabels,
  type SectionDraft,
} from '../seat-template'
import { usePageTitle } from '@/lib/use-page-title'
import { LoadingBlock } from '@/components/LoadingBlock'
import {
  MAX_PHOTO_MB,
  PHOTO_TYPES,
  VENUE_DETAILS_FORM,
  VENUE_EDITOR_STEPS,
  VENUE_SEATS_FORM,
  VENUE_SHAPE_LABEL,
} from '../constants'
import { VENUE_SHAPES } from '@/features/seating/layout/shapes'

function DetailsForm({
  venue,
  onBusy,
}: {
  venue: Venue | undefined
  onBusy: (busy: boolean) => void
}) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [values, setValues] = useState({
    name: venue?.name ?? '',
    address: venue?.address ?? '',
    city: venue?.city ?? '',
    country: venue?.country ?? '',
    time_zone: venue?.time_zone ?? '',
    capacity: venue ? String(venue.capacity) : '',
    layout_shape: venue?.layout_shape ?? 'oval',
  })
  const countries = useCountries()
  const zonesOf = (code: string) =>
    countries.data?.find((country) => country.code === code)?.time_zones ?? []
  const zones = zonesOf(values.country)
  const [photo, setPhoto] = useState<File | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)

  // One preview URL per chosen file, released when the file changes or the form closes
  const preview = useMemo(
    () => (photo ? URL.createObjectURL(photo) : null),
    [photo],
  )
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )

  const save = useMutation({
    mutationFn: () => {
      // Multipart, because the photo is a file; the other fields go along
      const body = new FormData()
      for (const [key, value] of Object.entries(values))
        body.append(key, value.trim())
      if (photo) body.append('photo', photo)
      return venue
        ? apiFetch<Venue>(`/venues/${venue.id}/`, { method: 'PATCH', body })
        : apiFetch<Venue>('/venues/', { method: 'POST', body })
    },
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: ['catalog', 'venues'] })
      setPhoto(null)
      setSaved(true)
      onBusy(false)
      navigate(`/admin/venues/${result.id}?step=seats`, { replace: !venue })
    },
    onError: (caught) => {
      onBusy(false)
      setErrors(firstFieldErrors(caught))
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const clientErrors: Record<string, string> = {}
    if (values.name.trim().length < 2)
      clientErrors.name = 'Enter the venue name.'
    if (!values.address.trim()) clientErrors.address = 'Enter the address.'
    if (!values.city.trim()) clientErrors.city = 'Enter the city.'
    if (!values.country) clientErrors.country = 'Choose the country.'
    if (!values.time_zone) clientErrors.time_zone = 'Choose the time zone.'
    const capacity = Number(values.capacity)
    if (!Number.isInteger(capacity) || capacity < 1)
      clientErrors.capacity = 'Enter a whole number of seats.'
    if (photo && photo.size > MAX_PHOTO_MB * 1024 * 1024)
      clientErrors.photo = `Use an image under ${MAX_PHOTO_MB} MB.`
    setErrors(clientErrors)
    setSaved(false)
    if (Object.keys(clientErrors).length === 0) {
      onBusy(true)
      save.mutate()
    }
  }

  const text = (key: keyof typeof values, label: string, max: number) => (
    <FormField id={`venue-${key}`} label={label} error={errors[key]}>
      {(control) => (
        <Input
          {...control}
          maxLength={max}
          value={values[key]}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })}
        />
      )}
    </FormField>
  )

  const shownPhoto = preview ?? venue?.photo ?? null

  return (
    <form
      id={VENUE_DETAILS_FORM}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_280px]"
    >
      <div className="flex flex-col gap-5">
        {saved && <Notice tone="success">Venue saved.</Notice>}
        {save.isError && Object.keys(errors).length === 0 && (
          <Notice tone="error">
            {errorMessage(save.error, 'The venue could not be saved.')}
          </Notice>
        )}
        {text('name', 'Name', 200)}
        {text('address', 'Address', 255)}
        <div className="grid gap-5 sm:grid-cols-2">
          {text('city', 'City', 100)}
          <FormField id="venue-country" label="Country" error={errors.country}>
            {(control) => (
              <CountrySelect
                {...control}
                value={values.country}
                onChange={(e) => {
                  const next = zonesOf(e.target.value)
                  setValues({
                    ...values,
                    country: e.target.value,
                    time_zone: next.length === 1 ? next[0] : '',
                  })
                }}
              />
            )}
          </FormField>
        </div>
        <FormField
          id="venue-time-zone"
          label="Time zone"
          hint="Event times at this venue are entered and shown in it. It can't change once the venue has events."
          error={errors.time_zone}
        >
          {(control) => (
            <NativeSelect
              {...control}
              value={values.time_zone}
              disabled={zones.length < 2}
              onChange={(e) =>
                setValues({ ...values, time_zone: e.target.value })
              }
            >
              <option value="">Select a time zone</option>
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replaceAll('_', ' ')}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField
            id="venue-capacity"
            label="Capacity"
            error={errors.capacity}
          >
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                value={values.capacity}
                onChange={(e) =>
                  setValues({ ...values, capacity: e.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id="venue-shape"
            label="Layout"
            hint="Shapes the seat map buyers see."
            error={errors.layout_shape}
          >
            {(control) => (
              <NativeSelect
                {...control}
                value={values.layout_shape}
                onChange={(e) =>
                  setValues({ ...values, layout_shape: e.target.value })
                }
              >
                {VENUE_SHAPES.map((shape) => (
                  <option key={shape} value={shape}>
                    {VENUE_SHAPE_LABEL[shape]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <span className="text-sm font-medium">Photo</span>
        <div className="aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted">
          {shownPhoto ? (
            <img
              src={shownPhoto}
              alt="Venue photo preview"
              className="size-full object-cover"
            />
          ) : (
            <span className="grid size-full place-items-center text-sm text-muted-foreground">
              No photo yet
            </span>
          )}
        </div>
        <label htmlFor="venue-photo" className="sr-only">
          Choose a photo
        </label>
        <input
          id="venue-photo"
          type="file"
          accept={PHOTO_TYPES}
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
          className="text-sm file:mr-3 file:h-9 file:rounded-md file:border file:border-hairline-strong file:bg-card file:px-3 file:text-sm file:font-medium hover:file:bg-muted"
        />
        <p className="text-[13px] text-muted-foreground">
          JPEG, PNG or WebP, up to {MAX_PHOTO_MB} MB. A wide shot of the room
          works best.
        </p>
        {errors.photo && <p className="text-sm text-danger">{errors.photo}</p>}
      </div>
    </form>
  )
}

let sectionCounter = 0
const newSection = (): SectionDraft => ({
  key: `s${++sectionCounter}`,
  name: '',
  rows: '',
  seatsPerRow: '',
})

function SeatTemplateEditor({
  venue,
  onBusy,
}: {
  venue: Venue
  onBusy: (busy: boolean) => void
}) {
  const client = useQueryClient()
  const template = useVenueTemplate(venue.id)
  const [sections, setSections] = useState<SectionDraft[]>(() => [newSection()])
  const [submitted, setSubmitted] = useState(false)
  const built = buildTemplate(sections, venue.capacity)

  // Live preview of the draft, drawn with the same layout as the real map
  const previewSeats = useMemo<LayoutSeatInput[]>(() => {
    const seats: LayoutSeatInput[] = []
    for (const section of sections) {
      const rows = parseRowLabels(section.rows)
      const count = Number(section.seatsPerRow)
      if (
        !section.name.trim() ||
        !rows ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > 500
      )
        continue
      for (const row of rows) {
        for (let seat = 1; seat <= count; seat += 1) {
          seats.push({
            id: `${section.key}-${row}-${seat}`,
            section: section.name.trim(),
            row_label: row,
            seat_number: seat,
          })
        }
      }
    }
    return seats.length <= 2000 ? seats : []
  }, [sections])

  const create = useMutation({
    mutationFn: () =>
      apiFetch(`/venues/${venue.id}/seats/`, {
        method: 'POST',
        body: built.payload,
      }),
    onSuccess: () => {
      onBusy(false)
      void client.invalidateQueries({
        queryKey: ['venues', 'template', venue.id],
      })
    },
    onError: () => onBusy(false),
  })

  if (template.isPending)
    return (
      <div
        aria-busy="true"
        className="h-64 animate-pulse rounded-lg bg-muted"
      />
    )
  if (template.isError)
    return <Notice tone="error">{template.error.message}</Notice>

  if (template.data.length > 0) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {template.data.length.toLocaleString()} seats. The seat map can't be
          replaced once events have sold seats from it.
        </p>
        <VenueMapPreview seats={template.data} shape={venue.layout_shape} />
      </div>
    )
  }

  const update = (key: string, changes: Partial<SectionDraft>) =>
    setSections((current) =>
      current.map((section) =>
        section.key === key ? { ...section, ...changes } : section,
      ),
    )

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form
        id={VENUE_SEATS_FORM}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          setSubmitted(true)
          if (built.payload) {
            onBusy(true)
            create.mutate()
          }
        }}
      >
        <p className="text-sm text-muted-foreground">
          Describe each section's rows. Write rows as a range (A-H, 1-12) or a
          list (AA, BB, CC).
        </p>
        {sections.map((section, index) => (
          <fieldset
            key={section.key}
            className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-[1fr_8rem_7rem_auto]"
          >
            <legend className="sr-only">Section {index + 1}</legend>
            <FormField
              id={`${section.key}-name`}
              label="Section"
              error={
                submitted ? built.errors[`${section.key}-name`] : undefined
              }
            >
              {(control) => (
                <Input
                  {...control}
                  maxLength={50}
                  value={section.name}
                  onChange={(e) =>
                    update(section.key, { name: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField
              id={`${section.key}-rows`}
              label="Rows"
              error={
                submitted ? built.errors[`${section.key}-rows`] : undefined
              }
            >
              {(control) => (
                <Input
                  {...control}
                  placeholder="A-H"
                  value={section.rows}
                  onChange={(e) =>
                    update(section.key, { rows: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField
              id={`${section.key}-seats`}
              label="Seats per row"
              error={
                submitted ? built.errors[`${section.key}-seats`] : undefined
              }
            >
              {(control) => (
                <Input
                  {...control}
                  inputMode="numeric"
                  value={section.seatsPerRow}
                  onChange={(e) =>
                    update(section.key, { seatsPerRow: e.target.value })
                  }
                />
              )}
            </FormField>
            <Button
              variant="ghost"
              size="sm"
              className="self-end sm:mb-1.5"
              disabled={sections.length === 1}
              onClick={() =>
                setSections((current) =>
                  current.filter((s) => s.key !== section.key),
                )
              }
            >
              Remove
            </Button>
          </fieldset>
        ))}
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => setSections((current) => [...current, newSection()])}
        >
          Add section
        </Button>

        <p className="tabular text-sm">
          {built.total.toLocaleString()} of {venue.capacity.toLocaleString()}{' '}
          seats
        </p>
        {submitted && (built.errors.total || built.errors.sections) && (
          <Notice tone="error">
            {built.errors.total ?? built.errors.sections}
          </Notice>
        )}
        {create.isError && (
          <Notice tone="error">
            {errorMessage(create.error, 'The seat map could not be saved.')}
          </Notice>
        )}
      </form>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Preview</span>
        {previewSeats.length > 0 ? (
          <VenueMapPreview
            seats={previewSeats}
            shape={venue.layout_shape}
            showTable={false}
          />
        ) : (
          <div className="grid aspect-[4/3] place-items-center rounded-lg border border-dashed border-hairline-strong text-sm text-muted-foreground">
            The map appears as you add sections.
          </div>
        )}
      </div>
    </div>
  )
}

export function AdminVenuePage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const isNew = id === undefined
  const venues = useVenues()
  const venue = !isNew && isUuid(id) ? venues.data?.byId.get(id) : undefined
  const template = useVenueTemplate(venue?.id)
  const [busy, setBusy] = useState(false)
  usePageTitle(isNew ? 'Add venue' : venue?.name)
  // The seat map needs the venue to exist, so it is the second step
  const step = venue && params.get('step') === 'seats' ? 1 : 0
  const hasSeats = Boolean(template.data && template.data.length > 0)

  if (!isNew && venues.isPending) {
    return <LoadingBlock label="Loading venue" className="h-96" />
  }
  if (!isNew && !venue) {
    return (
      <Notice tone="error">
        This venue could not be found.{' '}
        <Link to="/admin/venues" className="font-medium underline">
          Back to venues
        </Link>
      </Notice>
    )
  }

  return (
    <Steps
      title={
        venue ? (
          venue.name
        ) : (
          <>
            Add <span className="font-turn">a venue.</span>
          </>
        )
      }
      steps={VENUE_EDITOR_STEPS}
      current={step}
      reached={venue ? 1 : 0}
      onJump={(target) => setParams(target === 1 ? { step: 'seats' } : {})}
      note={
        venue
          ? `${venue.city}, ${countryName(venue.country)}. The seat map can’t change once events have sold seats from it.`
          : 'Save the place first; its seat map comes next.'
      }
      footer={
        step === 0 ? (
          <>
            <ButtonLink variant="outline" to="/admin/venues">
              Back to venues
            </ButtonLink>
            <Button
              type="submit"
              form={VENUE_DETAILS_FORM}
              variant="primary"
              disabled={busy}
            >
              {busy ? 'Saving…' : 'Save and continue to the seat map'}
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setParams({})}
            >
              Back
            </Button>
            {hasSeats ? (
              <ButtonLink
                variant="primary"
                to={`/admin/venues?selected=${venue?.id}`}
              >
                Done
              </ButtonLink>
            ) : (
              <Button
                type="submit"
                form={VENUE_SEATS_FORM}
                variant="primary"
                disabled={busy || template.isPending}
              >
                {busy ? 'Creating seats…' : 'Create seat map'}
              </Button>
            )}
          </>
        )
      }
    >
      {step === 0 ? (
        <>
          <h2 className="font-display text-3xl">Where is it?</h2>
          {/* Keyed by id, not updated_at: a save must not remount the form and drop its "saved" notice */}
          <DetailsForm
            key={venue?.id ?? 'new'}
            venue={venue}
            onBusy={setBusy}
          />
        </>
      ) : (
        venue && (
          <>
            <h2 className="font-display text-3xl">Lay out the seats</h2>
            <SeatTemplateEditor venue={venue} onBusy={setBusy} />
          </>
        )
      )}
    </Steps>
  )
}
