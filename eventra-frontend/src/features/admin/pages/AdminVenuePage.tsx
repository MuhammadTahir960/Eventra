import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { FormField } from '@/components/FormField'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { PhotoField } from '@/components/PhotoField'
import { Steps } from '@/components/Steps'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { NativeSelect } from '@/components/ui/native-select'
import { CountrySelect } from '@/features/catalog/CountrySelect'
import { useCountries, useVenues } from '@/features/catalog/hooks'
import type { Venue } from '@/features/catalog/types'
import { apiFetch, errorMessage, firstFieldErrors } from '@/lib/api-client'
import { countryName } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import { photoError } from '@/lib/photo'
import { VenueLayouts } from '../components/VenueLayouts'
import { usePageTitle } from '@/lib/use-page-title'
import { LoadingBlock } from '@/components/LoadingBlock'
import { VENUE_DETAILS_FORM, VENUE_EDITOR_STEPS } from '../constants'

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
  })
  const countries = useCountries()
  const zonesOf = (code: string) =>
    countries.data?.find((country) => country.code === code)?.time_zones ?? []
  const zones = zonesOf(values.country)
  const [photo, setPhoto] = useState<File | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...Object.fromEntries(
          Object.entries(values).map(([key, value]) => [key, value.trim()]),
        ),
        ...(photo ? { photo } : {}),
      }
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
    const tooBig = photoError(photo)
    if (tooBig) clientErrors.photo = tooBig
    setErrors(clientErrors)
    setSaved(false)
    if (Object.keys(clientErrors).length === 0) {
      onBusy(true)
      save.mutate()
    }
  }

  const text = (key: keyof typeof values, label: string, max: number) => (
    <TextField
      id={`venue-${key}`}
      label={label}
      error={errors[key]}
      maxLength={max}
      value={values[key]}
      onChange={(e) => setValues({ ...values, [key]: e.target.value })}
    />
  )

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
          <TextField
            id="venue-capacity"
            label="Capacity"
            error={errors.capacity}
            inputMode="numeric"
            value={values.capacity}
            onChange={(e) => setValues({ ...values, capacity: e.target.value })}
          />
        </div>
      </div>

      <PhotoField
        id="venue-photo"
        label="Photo"
        hint="A wide shot of the room works best."
        saved={venue?.photo}
        file={photo}
        error={errors.photo}
        onChange={setPhoto}
      />
    </form>
  )
}

export function AdminVenuePage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const isNew = id === undefined
  const venues = useVenues()
  const venue = !isNew && isUuid(id) ? venues.data?.byId.get(id) : undefined
  const [busy, setBusy] = useState(false)
  usePageTitle(isNew ? 'Add venue' : venue?.name)
  // The seat map needs the venue to exist, so it is the second step
  const step = venue && params.get('step') === 'seats' ? 1 : 0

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
          ? `${venue.city}, ${countryName(venue.country)}. Each event keeps its own copy of the seat map it uses.`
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
            <ButtonLink
              variant="primary"
              to={`/admin/venues?selected=${venue?.id}`}
            >
              Done
            </ButtonLink>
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
            <h2 className="font-display text-3xl">Seat maps</h2>
            <VenueLayouts venue={venue} />
          </>
        )
      )}
    </Steps>
  )
}
