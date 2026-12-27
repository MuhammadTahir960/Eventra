import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { type DialogControl, useConfirm } from '@/lib/use-dialog-open'
import { TextField } from '@/components/TextField'
import { Button } from '@/components/ui/button'
import type { EventItem } from '@/features/events/types'
import { firstFieldErrors } from '@/lib/api-client'
import { toLocalInput } from '@/lib/format'
import { type NewDates, usePostponeEvent, useRunningLate } from '../api'
import { VenueTimeNote } from './EventDetailFields'

type DialogProps = { event: EventItem } & DialogControl

// Moves an event's dates: asks for each of `fields`, in the venue's time
function DateDialog({
  event,
  control,
  label,
  title,
  description,
  confirmLabel,
  fields,
  request,
  fallback,
  onDone,
}: {
  event: EventItem
  control: DialogControl
  label: string
  title: string
  description: ReactNode
  confirmLabel: string
  fields: { name: keyof NewDates; label: string; missing: string }[]
  request: ReturnType<typeof usePostponeEvent>
  fallback: string
  onDone: () => void
}) {
  const { dialog, close, controlled } = useConfirm(request, fallback, control)
  const initial: NewDates = Object.fromEntries(
    fields.map(({ name }) => [
      name,
      toLocalInput(event[name], event.time_zone),
    ]),
  )
  const [values, setValues] = useState(initial)
  const [missing, setMissing] = useState(false)
  const refused = firstFieldErrors(request.error)
  const errorOf = ({ name, missing: text }: (typeof fields)[number]) =>
    missing && !values[name] ? text : refused[name]

  return (
    <ConfirmDialog
      {...dialog}
      error={!fields.some(errorOf) && dialog.error}
      onOpenChange={(next) => {
        dialog.onOpenChange(next)
        if (!next) setValues(initial)
        setMissing(false)
      }}
      trigger={
        controlled ? undefined : <Button variant="outline">{label}</Button>
      }
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      onConfirm={() => {
        if (fields.some(({ name }) => !values[name])) return setMissing(true)
        request.mutate(values, {
          onSuccess: () => {
            close()
            onDone()
          },
        })
      }}
    >
      <div className="flex flex-col gap-4">
        {fields.map((field) => (
          <TextField
            key={field.name}
            id={`${field.name}-${event.id}`}
            label={field.label}
            error={errorOf(field)}
            type="datetime-local"
            value={values[field.name]}
            // The end can't come before a start picked in the same dialog
            min={
              (field.name === 'end_datetime' && values.start_datetime) ||
              initial[field.name]
            }
            onChange={(e) => {
              setValues({ ...values, [field.name]: e.target.value })
              setMissing(false)
            }}
          />
        ))}
        <VenueTimeNote timeZone={event.time_zone} />
      </div>
    </ConfirmDialog>
  )
}

export function RunningLateButton({ event, ...control }: DialogProps) {
  return (
    <DateDialog
      event={event}
      control={control}
      label="Running late"
      title="Running late?"
      description={
        <>
          Move the end of{' '}
          <strong className="font-medium text-foreground">{event.title}</strong>{' '}
          later, for a delayed start, an overrun or a match finished the next
          day. Tickets stay valid; buyers are emailed if it moves to another
          day.
        </>
      }
      confirmLabel="Save new end time"
      fields={[
        {
          name: 'end_datetime',
          label: 'Now ends',
          missing: 'Pick a new end time.',
        },
      ]}
      request={useRunningLate(event.id)}
      fallback="The end time could not be changed."
      onDone={() => toast.success('End time updated')}
    />
  )
}

export function PostponeButton({ event, ...control }: DialogProps) {
  return (
    <DateDialog
      event={event}
      control={control}
      label="Postpone"
      title="Postpone this event?"
      description={
        <>
          Move{' '}
          <strong className="font-medium text-foreground">{event.title}</strong>{' '}
          to a later date. Tickets stay valid. Buyers are emailed and can get a
          full refund until a day before the new date.
        </>
      }
      confirmLabel="Postpone event"
      fields={[
        {
          name: 'start_datetime',
          label: 'New start',
          missing: 'Pick the new start.',
        },
        {
          name: 'end_datetime',
          label: 'New end',
          missing: 'Pick the new end.',
        },
      ]}
      request={usePostponeEvent(event.id)}
      fallback="The event could not be postponed."
      onDone={() =>
        toast.success('Event postponed', {
          description: 'Buyers are being emailed the new date.',
        })
      }
    />
  )
}
