import { MAX_TEXT_LENGTH } from '@/lib/constants'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { FormField } from '@/components/FormField'
import { TextField } from '@/components/TextField'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { PlaceOptions } from '@/features/events/components/PlaceOptions'
import { DATE_OPTIONS, DEFAULT_FILTERS } from '@/features/events/constants'
import {
  readPlace,
  toSearchParams,
  type EventDates,
} from '@/features/events/filters'
import { useEventLocations } from '@/features/events/hooks'

// Opens the events page with what was picked already filtered
export function EventSearch({ className }: { className?: string }) {
  const navigate = useNavigate()
  const locations = useEventLocations()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const query = toSearchParams({
      ...DEFAULT_FILTERS,
      ...readPlace(value('place')),
      search: value('q'),
      dates: value('dates') as EventDates,
    })
    navigate({ pathname: '/events', search: query.toString() })
  }

  return (
    <form role="search" onSubmit={handleSubmit} className={className}>
      <div className="panel grid items-end gap-3 p-4 shadow-none md:grid-cols-[1.6fr_1fr_1fr_auto] md:gap-4 md:pl-6">
        <TextField
          id="home-search"
          label="Event or venue"
          name="q"
          type="search"
          maxLength={MAX_TEXT_LENGTH}
          placeholder="Try “jazz”"
          autoComplete="off"
          className="border-hairline-strong"
        />
        <FormField id="home-place" label="City">
          {(control) => (
            <NativeSelect
              {...control}
              name="place"
              className="border-hairline-strong"
            >
              <PlaceOptions locations={locations.data ?? []} />
            </NativeSelect>
          )}
        </FormField>
        <FormField id="home-dates" label="Date">
          {(control) => (
            <NativeSelect
              {...control}
              name="dates"
              className="border-hairline-strong"
            >
              {DATE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <Button type="submit" className="h-11 px-6">
          Search
        </Button>
      </div>
    </form>
  )
}
