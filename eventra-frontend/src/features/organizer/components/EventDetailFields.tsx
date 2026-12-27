import { FormField } from '@/components/FormField'
import { PhotoField } from '@/components/PhotoField'
import { TextField } from '@/components/TextField'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { Category } from '@/features/catalog/types'
import {
  EVENT_PHOTO_HINT,
  MAX_DESCRIPTION_LENGTH,
  MAX_TICKETS_PER_BUYER,
} from '../constants'
import type { DraftErrors, EventDetails } from '../create-event'

// The event's own fields, shared by the create and edit forms. Each part takes
// the same props, so a page can put its own fields between them.
interface FieldsProps {
  values: EventDetails
  errors: DraftErrors
  disabled?: boolean
  onChange: (change: Partial<EventDetails>) => void
}

export function TitleField({
  values,
  errors,
  disabled,
  onChange,
}: FieldsProps) {
  return (
    <TextField
      id="event-title"
      label="Title"
      error={errors.title}
      value={values.title}
      maxLength={100}
      disabled={disabled}
      onChange={(event) => onChange({ title: event.target.value })}
    />
  )
}

export function CategoryField({
  categories,
  values,
  errors,
  disabled,
  onChange,
}: FieldsProps & { categories: Category[] }) {
  return (
    <FormField id="event-category" label="Category" error={errors.category}>
      {(control) => (
        <NativeSelect
          {...control}
          value={values.categoryId}
          disabled={disabled}
          onChange={(event) => onChange({ categoryId: event.target.value })}
        >
          {!values.categoryId && <option value="">Select a category</option>}
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </NativeSelect>
      )}
    </FormField>
  )
}

export function DateFields({
  timeZone,
  min,
  values,
  errors,
  disabled,
  onChange,
}: FieldsProps & {
  // The venue's; unset until one is chosen
  timeZone?: string
  // The earliest start, as an input value
  min?: string
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        id="event-start"
        label="Starts"
        error={errors.start}
        type="datetime-local"
        value={values.start}
        min={min}
        disabled={disabled}
        onChange={(event) => onChange({ start: event.target.value })}
      />
      <TextField
        id="event-end"
        label="Ends"
        error={errors.end}
        type="datetime-local"
        value={values.end}
        min={values.start || min}
        disabled={disabled}
        onChange={(event) => onChange({ end: event.target.value })}
      />
      {timeZone && <VenueTimeNote timeZone={timeZone} />}
    </div>
  )
}

export function VenueTimeNote({ timeZone }: { timeZone: string }) {
  return (
    <p className="text-sm text-muted-foreground sm:col-span-2">
      Times are local to the venue ({timeZone}).
    </p>
  )
}

export function AboutFields({
  savedPhoto,
  ticketsNote = '',
  values,
  errors,
  disabled,
  onChange,
}: FieldsProps & {
  savedPhoto?: string | null
  // Added to the "Tickets per buyer" hint
  ticketsNote?: string
}) {
  return (
    <>
      <FormField
        id="event-description"
        label="Description"
        error={errors.description}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={6}
            maxLength={MAX_DESCRIPTION_LENGTH}
            value={values.description}
            disabled={disabled}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        )}
      </FormField>

      <PhotoField
        id="event-photo"
        label="Photo (optional)"
        hint={EVENT_PHOTO_HINT}
        saved={savedPhoto}
        file={values.photo ?? null}
        error={errors.photo}
        disabled={disabled}
        onChange={(photo) => onChange({ photo })}
      />

      <TextField
        id="event-max-tickets"
        label="Tickets per buyer"
        hint={`The most one account can buy for this event (1 to ${MAX_TICKETS_PER_BUYER}).${ticketsNote}`}
        error={errors.maxTickets}
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_TICKETS_PER_BUYER}
        className="sm:w-40"
        value={values.maxTickets}
        disabled={disabled}
        onChange={(event) => onChange({ maxTickets: event.target.value })}
      />
    </>
  )
}
