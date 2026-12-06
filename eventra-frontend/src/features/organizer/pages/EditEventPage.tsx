import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { Steps } from '@/components/Steps'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { useCategories } from '@/features/catalog/hooks'
import { useEvent } from '@/features/events/hooks'
import { EVENT_STATUS } from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import { errorMessage, firstFieldErrors } from '@/lib/api-client'
import { formatAsTyped, toLocalInput } from '@/lib/format'
import { isUuid } from '@/lib/ids'
import { useUpdateEvent, type EventPatch } from '../api'
import { usePageTitle } from '@/lib/use-page-title'
import {
  EVENT_SERVER_FIELD,
  MAX_TICKETS_PER_BUYER,
  ORGANIZER_NOTICE_HOURS,
} from '../constants'
import { validateDetails } from '../create-event'
import { useAuth } from '@/features/auth/auth-store'

const FORM_TO_SERVER_FIELD = Object.fromEntries(
  Object.entries(EVENT_SERVER_FIELD).map(([server, form]) => [form, server]),
)
import { LoadingBlock } from '@/components/LoadingBlock'

interface Values {
  title: string
  description: string
  category: string
  start: string
  end: string
  maxTickets: string
}

function initialValues(event: EventItem): Values {
  return {
    title: event.title,
    description: event.description,
    category: event.category?.id ?? '',
    start: toLocalInput(event.start_datetime, event.time_zone),
    end: toLocalInput(event.end_datetime, event.time_zone),
    maxTickets: String(event.max_tickets_per_buyer),
  }
}

// Only the fields that really changed are sent, so an untouched date never
// sends the event back for approval
function diff(event: EventItem, values: Values): EventPatch {
  const patch: EventPatch = {}
  if (values.title.trim() !== event.title) patch.title = values.title.trim()
  if (values.description.trim() !== event.description)
    patch.description = values.description.trim()
  if (values.category !== (event.category?.id ?? ''))
    patch.category = values.category
  if (values.start !== toLocalInput(event.start_datetime, event.time_zone))
    patch.start_datetime = values.start
  if (values.end !== toLocalInput(event.end_datetime, event.time_zone))
    patch.end_datetime = values.end
  if (Number(values.maxTickets) !== event.max_tickets_per_buyer)
    patch.max_tickets_per_buyer = Number(values.maxTickets)
  return patch
}

const STEPS = ['Details', 'Review and save']

function EditForm({ event }: { event: EventItem }) {
  const [step, setStep] = useState(0)
  const categories = useCategories()
  const update = useUpdateEvent(event.id)
  const isAdmin = useAuth().user?.role === 'admin'
  const [values, setValues] = useState(() => initialValues(event))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{
    tone: 'success' | 'error'
    text: string
  } | null>(null)

  const patch = diff(event, values)
  const changed = Object.keys(patch).length > 0
  const needsReview =
    event.status !== 'pending_approval' &&
    ('title' in patch ||
      'category' in patch ||
      'start_datetime' in patch ||
      'end_datetime' in patch)

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((current) => ({ ...current, [key]: value }))
  }

  function handleSubmit(submit: FormEvent) {
    submit.preventDefault()
    if (step === 0) {
      const found = validate()
      setErrors(found)
      setNotice(null)
      if (Object.keys(found).length === 0) setStep(1)
      return
    }
    update.mutate(patch, {
      onSuccess: (saved) => {
        setValues(initialValues(saved))
        setStep(0)
        setNotice({
          tone: 'success',
          text:
            saved.status === 'pending_approval' &&
            event.status !== 'pending_approval'
              ? 'Saved. The event is back with an admin for approval.'
              : 'Changes saved.',
        })
      },
      onError: (caught) => {
        const fields = firstFieldErrors(caught)
        setErrors(fields)
        if (Object.keys(fields).length > 0) setStep(0)
        else
          setNotice({
            tone: 'error',
            text: errorMessage(caught, 'Your changes could not be saved.'),
          })
      },
    })
  }

  function validate() {
    const found = validateDetails(
      { ...values, categoryId: values.category },
      new Date(),
      isAdmin ? 0 : ORGANIZER_NOTICE_HOURS,
    )
    // Like the backend, check only what the edit sends; a new start is
    // checked against the end too. Errors show under the API's field names.
    const sent = new Set(Object.keys(patch))
    if (sent.has('start_datetime')) sent.add('end_datetime')
    return Object.fromEntries(
      Object.entries(found)
        .map(([field, message]) => [FORM_TO_SERVER_FIELD[field], message])
        .filter(([field]) => sent.has(field)),
    )
  }

  const categoryName = (id: string) =>
    categories.data?.list.find((category) => category.id === id)?.name ?? '—'
  const changes: [string, string, string][] = [
    ['title' in patch, 'Title', event.title, values.title.trim()],
    [
      'category' in patch,
      'Category',
      event.category?.name ?? '—',
      categoryName(values.category),
    ],
    [
      'start_datetime' in patch,
      'Starts',
      formatAsTyped(toLocalInput(event.start_datetime, event.time_zone)),
      formatAsTyped(values.start),
    ],
    [
      'end_datetime' in patch,
      'Ends',
      formatAsTyped(toLocalInput(event.end_datetime, event.time_zone)),
      formatAsTyped(values.end),
    ],
    ['description' in patch, 'Description', 'Previous text', 'New text'],
    [
      'max_tickets_per_buyer' in patch,
      'Tickets per buyer',
      String(event.max_tickets_per_buyer),
      values.maxTickets,
    ],
  ]
    .filter(([changedField]) => changedField)
    .map(([, ...rest]) => rest as [string, string, string])

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Steps
        title={
          <>
            Edit <span className="font-turn">the event.</span>
          </>
        }
        steps={STEPS}
        current={step}
        reached={1}
        onJump={(target) => target === 0 && setStep(0)}
        note="The venue, seat map and ticket prices are fixed once seats are on sale."
        footer={
          <>
            {step === 1 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep(0)}
              >
                Back
              </Button>
            ) : (
              <ButtonLink variant="outline" to="/organizer/events">
                Back to my events
              </ButtonLink>
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={!changed || update.isPending}
            >
              {step === 0
                ? 'Review changes'
                : update.isPending
                  ? 'Saving…'
                  : 'Save changes'}
            </Button>
          </>
        }
      >
        {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        {needsReview && (
          <Notice tone="warning">
            Changing the title, category or dates sends the event back to an
            admin for approval. It comes off sale until it's approved again.
          </Notice>
        )}
        {step === 0 ? (
          <>
            <h2 className="font-display text-3xl">Details</h2>
            <FormField id="edit-title" label="Title" error={errors.title}>
              {(control) => (
                <Input
                  {...control}
                  value={values.title}
                  maxLength={100}
                  onChange={(e) => set('title', e.target.value)}
                />
              )}
            </FormField>

            <FormField
              id="edit-category"
              label="Category"
              error={errors.category}
            >
              {(control) => (
                <NativeSelect
                  {...control}
                  value={values.category}
                  onChange={(e) => set('category', e.target.value)}
                >
                  {(categories.data?.list ?? [])
                    .filter(
                      (category) =>
                        !category.admin_only ||
                        category.id === event.category?.id,
                    )
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </NativeSelect>
              )}
            </FormField>

            <div className="grid gap-5 sm:grid-cols-2">
              <FormField
                id="edit-start"
                label="Starts"
                error={errors.start_datetime}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="datetime-local"
                    value={values.start}
                    onChange={(e) => set('start', e.target.value)}
                  />
                )}
              </FormField>
              <FormField id="edit-end" label="Ends" error={errors.end_datetime}>
                {(control) => (
                  <Input
                    {...control}
                    type="datetime-local"
                    value={values.end}
                    onChange={(e) => set('end', e.target.value)}
                  />
                )}
              </FormField>
              <p className="text-sm text-muted-foreground sm:col-span-2">
                Times are local to the venue ({event.time_zone}).
              </p>
            </div>

            <FormField
              id="edit-description"
              label="Description"
              error={errors.description}
            >
              {(control) => (
                <Textarea
                  {...control}
                  rows={6}
                  maxLength={5000}
                  value={values.description}
                  onChange={(e) => set('description', e.target.value)}
                />
              )}
            </FormField>

            <FormField
              id="edit-max-tickets"
              label="Tickets per buyer"
              hint={`The most one account can buy for this event (1 to ${MAX_TICKETS_PER_BUYER}). Tickets already sold aren't affected.`}
              error={errors.max_tickets_per_buyer}
            >
              {(control) => (
                <Input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_TICKETS_PER_BUYER}
                  className="sm:w-40"
                  value={values.maxTickets}
                  onChange={(e) => set('maxTickets', e.target.value)}
                />
              )}
            </FormField>
          </>
        ) : (
          <>
            <h2 className="font-display text-3xl">Check what changes</h2>
            <dl className="flex flex-col">
              {changes.map(([term, before, after]) => (
                <div
                  key={term}
                  className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border py-3"
                >
                  <dt className="w-36 shrink-0 text-sm font-semibold">
                    {term}
                  </dt>
                  <dd className="min-w-0 flex-1">
                    <span className="text-muted-foreground line-through">
                      {before}
                    </span>{' '}
                    → {after}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </Steps>
    </form>
  )
}

export function EditEventPage() {
  const { id } = useParams()
  const event = useEvent(id)
  usePageTitle(event.data ? `Edit: ${event.data.title}` : 'Edit event')

  if (!isUuid(id) || event.isError) {
    return (
      <Notice tone="error">
        {errorMessage(event.error, 'This event could not be found.')}
      </Notice>
    )
  }
  if (event.isPending) {
    return <LoadingBlock label="Loading event" className="h-96" />
  }

  const item = event.data
  const status = EVENT_STATUS[item.status]
  const terminal = item.status === 'cancelled' || item.status === 'completed'

  return (
    <div className="flex flex-col gap-6">
      <p className="flex flex-wrap items-center gap-3">
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        <span className="font-semibold">{item.title}</span>
      </p>
      {item.status === 'rejected' && item.rejection_reason && (
        <Notice tone="error">
          <strong className="font-semibold">Sent back:</strong>{' '}
          {item.rejection_reason}
        </Notice>
      )}
      {terminal ? (
        <Notice>
          A {status.label.toLowerCase()} event can no longer be edited.
        </Notice>
      ) : (
        // Keyed by id, not updated_at: a save must not remount the form and drop its notice
        <EditForm key={item.id} event={item} />
      )}
    </div>
  )
}
