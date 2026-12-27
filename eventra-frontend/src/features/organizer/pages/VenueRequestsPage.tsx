import type { Scope } from '@/features/dashboards/api'
import { useReviewVenueRequest } from '@/features/admin/api'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useConfirm } from '@/lib/use-dialog-open'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { EmptyState } from '@/components/EmptyState'
import { Pagination } from '@/components/Pagination'
import { FormField } from '@/components/FormField'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { formErrors } from '@/lib/api-client'
import { CountrySelect } from '@/features/catalog/CountrySelect'
import { countryName, formatDateTime } from '@/lib/format'
import {
  VENUE_REQUEST_STATUS,
  useCreateVenueRequest,
  useVenueRequests,
  type VenueRequest,
} from '../api'
import { MAX_NOTE_LENGTH } from '../constants'
import { usePageTitle } from '@/lib/use-page-title'
import { toast } from 'sonner'
import { TableFrame } from '@/components/TableFrame'
import { Facts, QueueItem, Workbench } from '@/components/Workbench'
import { useSelection } from '@/lib/use-selection'
import { pageParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { LoadingBlock } from '@/components/LoadingBlock'

const BLANK_REQUEST = { venue_name: '', city: '', country: '', notes: '' }

function RequestForm() {
  const create = useCreateVenueRequest()
  const [values, setValues] = useState(BLANK_REQUEST)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [sent, setSent] = useState(false)
  const failure =
    create.isError &&
    formErrors(create.error, 'The request could not be sent.').message

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const clientErrors: Record<string, string> = {}
    if (values.venue_name.trim().length < 2)
      clientErrors.venue_name = 'Enter the venue name.'
    if (!values.city.trim()) clientErrors.city = 'Enter the city.'
    if (!values.country) clientErrors.country = 'Choose the country.'
    setErrors(clientErrors)
    setSent(false)
    if (Object.keys(clientErrors).length > 0) return

    create.mutate(
      {
        venue_name: values.venue_name.trim(),
        city: values.city.trim(),
        country: values.country,
        notes: values.notes.trim(),
      },
      {
        onSuccess: () => {
          setValues(BLANK_REQUEST)
          setSent(true)
        },
        onError: (caught) => setErrors(formErrors(caught).fields),
      },
    )
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-5 panel p-6 lg:sticky lg:top-[calc(1.5rem+var(--demo-banner))]"
    >
      <div>
        <h2 className="font-display text-2xl">Ask for a venue</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Can't find your venue when creating an event? An admin adds it with
          its seat map.
        </p>
      </div>
      {sent && (
        <Notice tone="success">
          Request sent. You'll see its status below.
        </Notice>
      )}
      {failure && <Notice tone="error">{failure}</Notice>}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-1">
        <TextField
          id="vr-name"
          label="Venue name"
          error={errors.venue_name}
          maxLength={200}
          value={values.venue_name}
          onChange={(e) => setValues({ ...values, venue_name: e.target.value })}
        />
        <TextField
          id="vr-city"
          label="City"
          error={errors.city}
          maxLength={100}
          value={values.city}
          onChange={(e) => setValues({ ...values, city: e.target.value })}
        />
        <FormField id="vr-country" label="Country" error={errors.country}>
          {(control) => (
            <CountrySelect
              {...control}
              value={values.country}
              onChange={(e) =>
                setValues({ ...values, country: e.target.value })
              }
            />
          )}
        </FormField>
      </div>
      <FormField
        id="vr-notes"
        label="Notes"
        hint="Address, capacity, how the seating is laid out."
        error={errors.notes}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={4}
            maxLength={MAX_NOTE_LENGTH}
            value={values.notes}
            onChange={(e) => setValues({ ...values, notes: e.target.value })}
          />
        )}
      </FormField>
      <Button
        type="submit"
        variant="primary"
        className="w-fit"
        disabled={create.isPending}
      >
        {create.isPending ? 'Sending…' : 'Send request'}
      </Button>
    </form>
  )
}

// Admin decision on a pending request. Fulfil means the admin has created the
// venue; reject needs a note explaining why.
function ReviewButton({
  request,
  action,
}: {
  request: VenueRequest
  action: 'fulfil' | 'reject'
}) {
  const rejecting = action === 'reject'
  const [notes, setNotes] = useState('')
  const [reasonMissing, setReasonMissing] = useState(false)
  const review = useReviewVenueRequest(request.id)
  const { dialog, close } = useConfirm(
    review,
    'The request could not be updated.',
  )

  return (
    <ConfirmDialog
      {...dialog}
      onOpenChange={(open) => {
        dialog.onOpenChange(open)
        setReasonMissing(false)
      }}
      trigger={
        <Button variant={rejecting ? 'destructive' : 'primary'}>
          {rejecting ? 'Decline…' : 'Mark added'}
        </Button>
      }
      title={rejecting ? 'Decline this request?' : 'Mark as added?'}
      description={
        rejecting
          ? `Tell the organizer why "${request.venue_name}" won't be added.`
          : `Confirm that "${request.venue_name}" now exists as a venue with its seat map.`
      }
      confirmLabel={rejecting ? 'Decline request' : 'Mark added'}
      destructive={rejecting}
      onConfirm={() => {
        // The backend requires a reason; say so here instead of showing its raw error
        if (rejecting && !notes.trim()) return setReasonMissing(true)
        review.mutate(
          { action, notes: notes.trim() },
          {
            onSuccess: () => {
              toast.success(
                rejecting ? 'Request declined' : 'Request marked as added',
              )
              close()
              setNotes('')
            },
          },
        )
      }}
    >
      {/* Only a decline takes a note; marking it added has nothing to send */}
      {rejecting && (
        <FormField
          id={`notes-${request.id}`}
          label="Reason"
          error={
            reasonMissing
              ? 'Tell the organizer why it won’t be added.'
              : undefined
          }
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              maxLength={MAX_NOTE_LENGTH}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value)
                setReasonMissing(false)
              }}
            />
          )}
        </FormField>
      )}
    </ConfirmDialog>
  )
}

function RequestPanel({ request }: { request: VenueRequest }) {
  const status = VENUE_REQUEST_STATUS[request.status]
  return (
    <>
      <StatusBadge tone={status.tone} className="self-start">
        {status.label}
      </StatusBadge>
      <h2 className="font-display text-[26px] leading-tight">
        {request.venue_name}
      </h2>
      <Facts
        items={[
          ['City', request.city],
          ['Country', countryName(request.country)],
          ['Asked on', formatDateTime(request.created_at)],
        ]}
      />
      {request.notes && (
        <div>
          <p className="text-caption font-semibold">Their notes</p>
          <p className="whitespace-pre-line">{request.notes}</p>
        </div>
      )}
      {request.admin_notes && (
        <div>
          <p className="text-caption font-semibold">Reason given</p>
          <p className="whitespace-pre-line">{request.admin_notes}</p>
        </div>
      )}
      {request.status === 'pending' && (
        <>
          <p className="border-t border-border pt-4 text-sm text-muted-foreground">
            Add the venue under Venues first, then mark this added.
          </p>
          <div className="flex flex-wrap gap-2">
            <ReviewButton request={request} action="fulfil" />
            <ReviewButton request={request} action="reject" />
          </div>
        </>
      )}
    </>
  )
}

function OwnRequests({ list }: { list: VenueRequest[] }) {
  return (
    <TableFrame>
      <thead>
        <tr>
          <th scope="col">Venue</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {list.map((request) => {
          const status = VENUE_REQUEST_STATUS[request.status]
          return (
            <tr key={request.id}>
              <td className="min-w-48">
                <span className="font-medium">{request.venue_name}</span>
                <span className="block text-caption text-muted-foreground">
                  {request.city}, {countryName(request.country)}, sent{' '}
                  <span className="tabular">
                    {formatDateTime(request.created_at)}
                  </span>
                </span>
              </td>
              <td>
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                {request.admin_notes && (
                  <span className="mt-1 block max-w-72 text-caption text-muted-foreground">
                    “{request.admin_notes}”
                  </span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </TableFrame>
  )
}

export function VenueRequestsPage({ scope }: { scope: Scope }) {
  usePageTitle('Venue requests')
  const [params, setParams] = useSearchParams()
  const page = pageParam(params.get('page'))
  // Admins work oldest first; organizers read their newest first
  const requests = useVenueRequests({
    ordering: scope === 'admin' ? 'asked' : '-asked',
    page,
  })
  const pending = useVenueRequests(
    { ordering: 'asked', status: 'pending', page: 1 },
    scope === 'admin',
  )
  const list = requests.data?.results ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (r) => r.id,
  )
  const waiting = pending.data?.count ?? 0
  // The card on show stays through a new page
  const pages = requests.data && (
    <Pagination
      page={page}
      data={requests.data}
      onPage={(next) => setParams(listParams({ page: next, selected }))}
    />
  )

  const body = failedToLoad(requests) ? (
    <LoadError query={requests} />
  ) : requests.isPending ? (
    <LoadingBlock label="Loading requests" className="h-40" />
  ) : list.length === 0 ? (
    <EmptyState
      outline="rows"
      title={scope === 'admin' ? 'Nothing' : 'No requests'}
      turn={scope === 'admin' ? 'waiting.' : 'yet.'}
      body={
        scope === 'admin'
          ? 'Venues that organizers ask for appear here.'
          : "Requests you send appear here with the admin's answer."
      }
    />
  ) : null

  if (scope === 'organizer') {
    return (
      <div className="flex flex-col gap-8">
        <PageHeader size="md" title="Venue requests" />
        <div className="flex flex-col-reverse gap-7 lg:flex-row lg:items-start">
          <section className="flex min-w-0 flex-col gap-4 lg:flex-1">
            {body ?? (
              <>
                <OwnRequests list={list} />
                {pages}
              </>
            )}
          </section>
          <div className="lg:w-[420px] lg:shrink-0">
            <RequestForm />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Venue requests"
        description={
          waiting > 0
            ? `${waiting} waiting, oldest first.`
            : 'Requests from organizers for venues that are missing.'
        }
      />
      {body ?? (
        <Workbench
          panelKey={selected}
          label="Venue request"
          open={open}
          onBack={close}
          backLabel="Venue requests"
          listClassName="lg:w-[360px] lg:shrink-0"
          panel={chosen && <RequestPanel request={chosen} />}
          list={
            <>
              <ol className="flex flex-col gap-1.5">
                {list.map((request) => {
                  const status = VENUE_REQUEST_STATUS[request.status]
                  return (
                    <QueueItem
                      key={request.id}
                      selected={request.id === selected}
                      onSelect={() => select(request.id)}
                      title={request.venue_name}
                      badge={
                        request.status === 'pending' ? undefined : (
                          <StatusBadge tone={status.tone}>
                            {status.label}
                          </StatusBadge>
                        )
                      }
                      lines={[
                        `${request.city}, ${countryName(request.country)}`,
                        `Asked ${formatDateTime(request.created_at)}`,
                      ]}
                    />
                  )
                })}
              </ol>
              {pages}
            </>
          }
        />
      )}
    </div>
  )
}
