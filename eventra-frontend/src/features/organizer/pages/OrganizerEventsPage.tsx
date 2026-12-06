import { Menu } from '@base-ui/react/menu'
import { MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { menuItemClass, menuPopupClass } from '@/components/AccountMenu'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { type DialogControl, useDialogOpen } from '@/lib/use-dialog-open'
import { HoldToConfirmButton } from '@/components/HoldToConfirmButton'
import { EmptyState } from '@/components/EmptyState'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-store'
import { useRejectEvent } from '@/features/admin/api'
import { RetryRefundsButton } from '@/features/admin/components/RetryRefundsButton'
import { PAYOUT_LABEL } from '@/features/dashboards/constants'
import { EVENT_STATUS, TERMINAL } from '@/features/events/status'
import type { EventItem, EventStatus } from '@/features/events/types'
import { errorMessage, firstFieldErrors } from '@/lib/api-client'
import {
  formatDateTime,
  formatDateTimeZoned,
  formatDay,
  formatMoney,
  plural,
  toLocalInput,
  waitedFor,
} from '@/lib/format'
import {
  type EventListFilters,
  type EventSales,
  useCancelEvent,
  useEventSales,
  useMoveToTrash,
  useEventList,
  usePostponeEvent,
  useRestoreEvent,
  useRunningLate,
} from '../api'
import { canPostpone, canRunLate } from '../running-late'
import { listParams } from '@/lib/pagination'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'
import { EventTitleCell } from '@/features/events/components/EventTitleCell'
import { TableFrame } from '@/components/TableFrame'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Facts, KeyFigure, Workbench } from '@/components/Workbench'
import { Pagination } from '@/components/Pagination'
import { SearchForm } from '@/components/SearchForm'
import { ViewTabs } from '@/components/ViewTabs'
import { NativeSelect } from '@/components/ui/native-select'
import { pageParam } from '@/lib/ids'
import type { Scope } from '@/features/dashboards/api'
import { doorIsOpen, doorPath, salesPath } from '@/features/dashboards/paths'
import { SELECTED_ROW, useSelection } from '@/lib/use-selection'

function RunningLateButton({
  event,
  ...control
}: { event: EventItem } & DialogControl) {
  const { open, setOpen, controlled } = useDialogOpen(control)
  const initialEnd = toLocalInput(event.end_datetime, event.time_zone)
  const [end, setEnd] = useState(initialEnd)
  const [missing, setMissing] = useState(false)
  const runLate = useRunningLate(event.id)
  const fieldError = missing
    ? 'Pick a new end time.'
    : firstFieldErrors(runLate.error).end_datetime

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setEnd(initialEnd)
          runLate.reset()
        }
        setMissing(false)
      }}
      trigger={
        controlled ? undefined : <Button variant="outline">Running late</Button>
      }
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
      pending={runLate.isPending}
      onConfirm={() => {
        if (!end) return setMissing(true)
        runLate.mutate(end, {
          onSuccess: () => {
            setOpen(false)
            toast.success('End time updated')
          },
        })
      }}
    >
      <FormField
        id={`late-end-${event.id}`}
        label="Now ends"
        error={fieldError}
      >
        {(control) => (
          <Input
            {...control}
            type="datetime-local"
            value={end}
            min={toLocalInput(event.end_datetime, event.time_zone)}
            onChange={(e) => {
              setEnd(e.target.value)
              setMissing(false)
            }}
          />
        )}
      </FormField>
      <p className="mt-2 text-sm text-muted-foreground">
        Times are local to the venue ({event.time_zone}).
      </p>
      {runLate.isError && !fieldError && (
        <Notice tone="error" className="mt-3">
          {errorMessage(runLate.error, 'The end time could not be changed.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

function PostponeButton({
  event,
  ...control
}: { event: EventItem } & DialogControl) {
  const { open, setOpen, controlled } = useDialogOpen(control)
  const initialStart = toLocalInput(event.start_datetime, event.time_zone)
  const initialEnd = toLocalInput(event.end_datetime, event.time_zone)
  const [start, setStart] = useState(initialStart)
  const [end, setEnd] = useState(initialEnd)
  const [missing, setMissing] = useState(false)
  const postpone = usePostponeEvent(event.id)
  const fields = firstFieldErrors(postpone.error)
  const startError =
    missing && !start ? 'Pick the new start.' : fields.start_datetime
  const endError = missing && !end ? 'Pick the new end.' : fields.end_datetime

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setStart(initialStart)
          setEnd(initialEnd)
          postpone.reset()
        }
        setMissing(false)
      }}
      trigger={
        controlled ? undefined : <Button variant="outline">Postpone</Button>
      }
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
      pending={postpone.isPending}
      onConfirm={() => {
        if (!start || !end) return setMissing(true)
        postpone.mutate(
          {
            start_datetime: start,
            end_datetime: end,
          },
          {
            onSuccess: () => {
              setOpen(false)
              toast.success('Event postponed', {
                description: 'Buyers are being emailed the new date.',
              })
            },
          },
        )
      }}
    >
      <div className="flex flex-col gap-4">
        <FormField
          id={`postpone-start-${event.id}`}
          label="New start"
          error={startError}
        >
          {(control) => (
            <Input
              {...control}
              type="datetime-local"
              value={start}
              min={toLocalInput(event.start_datetime, event.time_zone)}
              onChange={(e) => {
                setStart(e.target.value)
                setMissing(false)
              }}
            />
          )}
        </FormField>
        <FormField
          id={`postpone-end-${event.id}`}
          label="New end"
          error={endError}
        >
          {(control) => (
            <Input
              {...control}
              type="datetime-local"
              value={end}
              min={start}
              onChange={(e) => {
                setEnd(e.target.value)
                setMissing(false)
              }}
            />
          )}
        </FormField>
        <p className="text-sm text-muted-foreground">
          Times are local to the venue ({event.time_zone}).
        </p>
      </div>
      {postpone.isError && !startError && !endError && (
        <Notice tone="error" className="mt-3">
          {errorMessage(postpone.error, 'The event could not be postponed.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

function cancelLabel(event: Pick<EventItem, 'status'>, refunds: boolean) {
  if (event.status === 'completed') return 'Void and refund everyone…'
  return refunds ? 'Cancel and refund everyone…' : 'Cancel event…'
}

// Cancelling refunds every buyer, so it always goes through a confirmation
export function CancelEventButton({
  event,
  refunds = true,
  ...control
}: {
  // Only these fields, so the payouts page can void from a payout row
  event: Pick<EventItem, 'id' | 'title' | 'status'>
  // False when nobody holds a ticket, so there's nothing to refund
  refunds?: boolean
} & DialogControl) {
  const { open, setOpen, controlled } = useDialogOpen(control)
  const cancel = useCancelEvent()
  const [error, setError] = useState<string | null>(null)
  // Bumped after a failure so the hold button re-arms
  const [attempt, setAttempt] = useState(0)
  const hintId = `cancel-hint-${event.id}`
  // An ended event is voided (abandoned or didn't happen), not cancelled
  const voiding = event.status === 'completed'
  const unsold = !refunds

  function confirm() {
    cancel.mutate(event.id, {
      onSuccess: () => {
        setOpen(false)
        toast.success(voiding ? 'Event voided' : 'Event cancelled', {
          description: unsold
            ? undefined
            : 'Every buyer is being refunded in full.',
        })
      },
      onError: (caught) => {
        setError(errorMessage(caught, 'The event could not be cancelled.'))
        setAttempt((n) => n + 1)
      },
    })
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setError(null)
      }}
      trigger={
        controlled ? undefined : (
          <Button variant="destructive">{cancelLabel(event, refunds)}</Button>
        )
      }
      title={voiding ? 'Void and refund everyone?' : 'Cancel this event?'}
      description={
        voiding ? (
          <>
            <strong className="font-medium text-foreground">
              {event.title}
            </strong>{' '}
            has ended. Use this only if it didn't take place or was abandoned.
            Every buyer gets a full refund and no payout is made. This can't be
            undone.
          </>
        ) : (
          <>
            <strong className="font-medium text-foreground">
              {event.title}
            </strong>{' '}
            {unsold
              ? "will be cancelled. Nobody holds a ticket, so there's nothing to refund. This can't be undone."
              : "will be taken off sale and every buyer is refunded in full. This can't be undone."}
          </>
        )
      }
      confirmLabel={voiding ? 'Void event' : 'Cancel event'}
      destructive
      pending={cancel.isPending}
      onConfirm={confirm}
      // Refunding every buyer is the most destructive action in the app, so
      // it takes a deliberate hold rather than one click
      confirmControl={
        <HoldToConfirmButton
          key={attempt}
          label={voiding ? 'Hold to void event' : 'Hold to cancel event'}
          confirmedLabel={voiding ? 'Voiding…' : 'Cancelling…'}
          hintId={hintId}
          disabled={cancel.isPending}
          onConfirm={confirm}
        />
      }
    >
      <p id={hintId} className="text-[13px] text-muted-foreground">
        Press and hold the button until it fills to confirm.
      </p>
      {error && (
        <Notice tone="error" className="mt-3">
          {error}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

// Reversible from the trash, so no confirmation: the toast offers Undo instead
function useMoveToTrashWithUndo() {
  const trash = useMoveToTrash()
  const restore = useRestoreEvent()
  return (event: EventItem) =>
    trash.mutate(event.id, {
      onSuccess: () =>
        toast.success('Moved to trash', {
          description: event.title,
          action: {
            label: 'Undo',
            // The row is gone by now, so report a failure here
            onClick: () =>
              void restore
                .mutateAsync(event.id)
                .catch((caught: unknown) =>
                  toast.error(
                    errorMessage(caught, 'The event could not be restored.'),
                  ),
                ),
          },
        }),
      onError: (caught) =>
        toast.error(
          errorMessage(caught, 'The event could not be moved to the trash.'),
        ),
    })
}

// What the admin's Events page does with a decision: approving waits a few
// seconds for an Undo, and either way the next listing opens
type ReviewHandlers = {
  approve: (event: EventItem) => void
  sentBack: (event: EventItem) => void
}

// An admin's decision on a listing waiting for review. Sending it back needs a
// note; buyers (an on-sale event back in review) keep their tickets either way.
function ReviewActions({
  event,
  handlers,
}: {
  event: EventItem
  handlers: ReviewHandlers
}) {
  const reject = useRejectEvent()
  const [reason, setReason] = useState('')
  const [reasonMissing, setReasonMissing] = useState(false)
  const [writing, setWriting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const buttons = useRef<HTMLDivElement>(null)
  // The note box can push its own Send back button below the window
  useEffect(() => {
    if (writing) buttons.current?.scrollIntoView({ block: 'nearest' })
  }, [writing])
  const held = event.tickets_held ?? 0

  function sendBack() {
    // The backend requires a reason; say so here instead of showing its raw error
    if (!reason.trim()) return setReasonMissing(true)
    reject.mutate(
      { id: event.id, reason: reason.trim() },
      { onSuccess: () => handlers.sentBack(event) },
    )
  }

  const approveButton = (
    <Button
      variant="primary"
      onClick={held > 0 ? undefined : () => handlers.approve(event)}
    >
      Approve and put on sale
    </Button>
  )

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      {held > 0 && (
        <p className="rounded-lg bg-muted px-3 py-2.5 text-sm">
          <span className="font-semibold">Edited after it went on sale.</span>{' '}
          Buyers hold {plural(held, 'ticket')}; they keep them whatever you
          decide, and sales stay paused until you do.
        </p>
      )}
      {writing && (
        <FormField
          id={`reason-${event.id}`}
          label="Note to the organizer, needed to send it back"
          error={
            reasonMissing ? 'Tell the organizer what to change.' : undefined
          }
        >
          {(control) => (
            <Textarea
              {...control}
              autoFocus
              rows={2}
              maxLength={2000}
              placeholder="What needs to change…"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setReasonMissing(false)
              }}
            />
          )}
        </FormField>
      )}
      {reject.isError && (
        <Notice tone="error">
          {errorMessage(reject.error, 'The event could not be sent back.')}
        </Notice>
      )}
      <div
        ref={buttons}
        className="flex scroll-mb-6 flex-wrap justify-end gap-2"
      >
        {writing ? (
          <>
            <Button
              variant="ghost"
              disabled={reject.isPending}
              onClick={() => {
                setWriting(false)
                setReasonMissing(false)
                reject.reset()
              }}
            >
              Keep reviewing
            </Button>
            <Button
              variant="outline"
              disabled={reject.isPending}
              onClick={sendBack}
            >
              {reject.isPending ? 'Sending back…' : 'Send back'}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={() => setWriting(true)}>
            Send back…
          </Button>
        )}
        {writing ? null : held > 0 ? (
          // Buyers are emailed the new details, so changes get a second look
          <ConfirmDialog
            trigger={approveButton}
            title="Approve the changes?"
            description={`${event.title} goes back on sale with its edited details, and its buyers are emailed them.`}
            confirmLabel="Approve the changes"
            open={confirming}
            onOpenChange={setConfirming}
            onConfirm={() => {
              setConfirming(false)
              handlers.approve(event)
            }}
          />
        ) : (
          approveButton
        )}
      </div>
    </div>
  )
}

function statusLine(event: EventItem, scope: Scope): string | undefined {
  if (event.status === 'pending_approval')
    return scope === 'admin'
      ? 'Goes on sale the moment you approve it'
      : 'Waiting for an Eventra admin to review it'
  if (event.status === 'rejected' && event.sent_back_at)
    return `Sent back ${formatDay(event.sent_back_at)}`
  if (event.status === 'completed' && event.completed_at)
    return `Completed ${formatDay(event.completed_at, event.time_zone)}`
  return undefined
}

// The selected event in full: what it is, how it's selling, where to go next
// and what can be done to it. Shared by My events and the admin's Events page.
function EventPanel({
  event,
  scope,
  review,
}: {
  event: EventItem
  scope: Scope
  // The admin's Events page passes these to review a pending listing here
  review?: ReviewHandlers
}) {
  const { user } = useAuth()
  const sales = useEventSales(event.id)
  const status = EVENT_STATUS[event.status]
  const terminal = TERMINAL.includes(event.status)
  const { venue, category, home_team: home, away_team: away } = event
  const data = sales.data
  const sold = data?.tickets_sold ?? 0
  const hasBuyers = (data?.tickets_kept ?? 0) > 0
  const pending = event.status === 'pending_approval'
  const line = statusLine(event, scope)
  const reviewing = scope === 'admin' && pending
  // Editing is owner-only on the server: admins edit only Eventra's own events
  const editable =
    !terminal &&
    (scope === 'admin'
      ? event.organizer === user?.id
      : event.event_type !== 'sports_match')
  const cancellable =
    event.status === 'approved' ||
    event.status === 'rejected' ||
    (pending && (scope === 'organizer' || hasBuyers))
  const dates = (canPostpone(event) || canRunLate(event)) && !reviewing
  const moveToTrash = useMoveToTrashWithUndo()
  // What it is and, for admins, whose it is: "Theatre & Drama · By Omar"
  const subtitle = [
    home && away ? `${home.name} v ${away.name}` : category?.name,
    scope === 'admin' && event.organizer_name && `By ${event.organizer_name}`,
  ]
    .filter(Boolean)
    .join(' · ')
  const [dialog, setDialog] = useState<'postpone' | 'late' | 'cancel' | null>(
    null,
  )
  const opened = (name: typeof dialog) => ({
    open: dialog === name,
    onOpenChange: (next: boolean) => setDialog(next ? name : null),
  })
  const figures =
    data &&
    (event.status === 'approved' || event.status === 'completed' || sold > 0)

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          {line && (
            <span className="text-sm text-muted-foreground">{line}</span>
          )}
        </div>
        {(dates || cancellable || terminal) && (
          <Menu.Root>
            <Menu.Trigger
              aria-label="More actions"
              className="-mt-2 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-muted aria-expanded:bg-muted"
            >
              <HugeiconsIcon icon={MoreHorizontalIcon} size={20} aria-hidden />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner sideOffset={4} align="end" className="z-50">
                <Menu.Popup className={`w-64 ${menuPopupClass}`}>
                  {canPostpone(event) && !reviewing && (
                    <Menu.Item
                      className={menuItemClass}
                      onClick={() => setDialog('postpone')}
                    >
                      Postpone…
                    </Menu.Item>
                  )}
                  {canRunLate(event) && !reviewing && (
                    <Menu.Item
                      className={menuItemClass}
                      onClick={() => setDialog('late')}
                    >
                      Running late…
                    </Menu.Item>
                  )}
                  {dates && (cancellable || terminal) && (
                    <Menu.Separator className="mx-1 my-1 h-px bg-border" />
                  )}
                  {terminal && (
                    <Menu.Item
                      className={menuItemClass}
                      onClick={() => moveToTrash(event)}
                    >
                      Move to trash
                    </Menu.Item>
                  )}
                  {cancellable && (
                    <Menu.Item
                      className={cn(menuItemClass, 'text-danger')}
                      onClick={() => setDialog('cancel')}
                    >
                      {cancelLabel(event, hasBuyers)}
                    </Menu.Item>
                  )}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-[clamp(1.75rem,3vw,2.25rem)] leading-tight">
          {event.title}
        </h2>
        {subtitle && (
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        )}
      </div>
      <Facts
        className="sm:grid-cols-[max-content_minmax(0,1fr)]"
        items={[
          ['When', formatDateTimeZoned(event.start_datetime, event.time_zone)],
          ['Where', venue ? `${venue.name}, ${venue.city}` : '—'],
        ]}
      />
      {data && data.tiers.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {data.tiers.map((tier) => (
            <li
              key={tier.name}
              className="rounded-full border border-border px-3 py-1 text-[13px]"
            >
              {tier.name}{' '}
              <span className="tabular font-semibold">
                {formatMoney(tier.price, data.currency)}
              </span>
              {sold > 0 && (
                <span className="tabular text-muted-foreground">
                  {' '}
                  · {tier.sold} of {tier.capacity}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {event.description && <Description text={event.description} />}

      {event.status === 'rejected' && (
        <div className="flex flex-col gap-2">
          {event.rejection_reason && (
            <p className="rounded-2xl bg-danger-bg px-4 py-3 text-danger">
              <span className="font-semibold">Sent back: </span>
              {event.rejection_reason}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {scope === 'admin'
              ? 'Waiting for the organizer to edit and resubmit. It comes back here as pending.'
              : 'Edit it and resubmit; an admin reviews it again.'}
            {hasBuyers && ' Buyers keep their tickets while it’s fixed.'}
          </p>
        </div>
      )}

      {figures && (
        <KeyFigure
          label="Sold"
          value={`${sold.toLocaleString()} / ${data.capacity.toLocaleString()}`}
        >
          <Facts
            className="flex flex-wrap gap-x-7"
            items={cardFigures(event, data)}
          />
        </KeyFigure>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {editable && (
          <Link to={`/${scope}/events/${event.id}`} className="link">
            Edit event →
          </Link>
        )}
        {(event.status === 'approved' ||
          event.status === 'completed' ||
          sold > 0) && (
          <Link to={salesPath(scope, event.id)} className="link">
            Sales report →
          </Link>
        )}
        {event.status !== 'cancelled' && (
          <Link to={`/events/${event.id}`} className="link">
            View listing →
          </Link>
        )}
        {/* Only once the door is open, as on the dashboard */}
        {event.status === 'approved' &&
          event.door_opens_at &&
          doorIsOpen(event.door_opens_at) && (
            <Link to={doorPath(scope, event.id)} className="link">
              Door check →
            </Link>
          )}
        {event.status === 'completed' && (
          <Link to={`/${scope}/payouts`} className="link">
            Payout →
          </Link>
        )}
      </div>

      {reviewing && review && <ReviewActions event={event} handlers={review} />}

      {scope === 'admin' &&
        event.status === 'cancelled' &&
        (data?.failed_refunds ?? 0) > 0 && (
          <div className="border-t border-border pt-4">
            <RetryRefundsButton eventId={event.id} />
          </div>
        )}

      {/* Opened from the menu above */}
      {canPostpone(event) && (
        <PostponeButton event={event} {...opened('postpone')} />
      )}
      {canRunLate(event) && (
        <RunningLateButton event={event} {...opened('late')} />
      )}
      {cancellable && (
        <CancelEventButton
          event={event}
          refunds={hasBuyers}
          {...opened('cancel')}
        />
      )}
    </>
  )
}

// Two lines of the description, and the rest on request (only offered when
// something is actually cut off)
function Description({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [full, setFull] = useState(false)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const paragraph = ref.current
    if (paragraph && !full)
      setClipped(paragraph.scrollHeight > paragraph.clientHeight + 1)
  }, [text, full])
  return (
    <div className="flex flex-col items-start gap-1">
      <p
        ref={ref}
        className={`max-w-[70ch] whitespace-pre-line ${full ? '' : 'line-clamp-2'}`}
      >
        {text}
      </p>
      {(clipped || full) && (
        <button
          type="button"
          className="link -my-1 min-h-8 text-sm"
          aria-expanded={full}
          onClick={() => setFull(!full)}
        >
          {full ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

// What sits beside the card's "Sold": money for the event's stage, and when
// the door opens while it's on sale
function cardFigures(event: EventItem, data: EventSales): [string, string][] {
  const money: [string, string][] =
    event.status === 'completed'
      ? [
          ['Attended', `${data.attended} of ${data.tickets_kept}`],
          [
            'Payout',
            `${formatMoney(data.net_amount, data.currency)}, ${PAYOUT_LABEL[data.payout_status].toLowerCase()}`,
          ],
        ]
      : event.status === 'cancelled'
        ? [['Refunded', formatMoney(data.refunded, data.currency)]]
        : [['Gross', formatMoney(data.gross_revenue, data.currency)]]
  return event.status === 'approved' && event.door_opens_at
    ? [
        ...money,
        ['Door opens', formatDateTime(event.door_opens_at, event.time_zone)],
      ]
    : money
}

export function OrganizerEventsPage() {
  usePageTitle('My events')
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="My events"
        description="Every event you've listed. Edits to dates, venue or category go back to an admin for approval."
      />
      <EventsWorkbench scope="organizer" />
    </div>
  )
}

type View = 'queue' | 'all'

// The first tab of each events page: what waits on the person viewing it
const QUEUE: Record<
  Scope,
  {
    statuses: EventStatus[]
    label: string
    empty: string
    emptyBody: string
    noMatch: string
    back: string
  }
> = {
  admin: {
    statuses: ['pending_approval'],
    label: 'To review',
    empty: 'Nothing waiting for review',
    emptyBody: 'New listings and edits to events on sale appear here.',
    noMatch: 'No listing waiting for review matches your search.',
    back: 'Events',
  },
  organizer: {
    // What waits on the organizer; pending waits on an admin, so it's in All
    statuses: ['rejected'],
    label: 'Sent back',
    empty: 'Nothing sent back',
    emptyBody:
      'If an admin asks for changes, the event shows up here with their note.',
    noMatch: 'Nothing sent back matches your search.',
    back: 'My events',
  },
}

// What the admin page lends the workbench to approve with an Undo window
export type Approval = {
  hidden: ReadonlySet<string>
  start: (event: EventItem, left: number, onUndo: () => void) => void
}

// An events page below its header: two paged tabs (the queue, oldest first,
// and every other event, newest listed first), one
// search for both, and the selected event's card beside them. It opens on the
// queue while anything is in it. Shared by the admin's Events and My events.
export function EventsWorkbench({
  scope,
  approval,
}: {
  scope: Scope
  approval?: Approval
}) {
  const queue = QUEUE[scope]
  const others = (Object.keys(EVENT_STATUS) as EventStatus[]).filter(
    (status) => !queue.statuses.includes(status),
  )
  // Filters live in the URL so a reload, the back button or a shared link
  // keeps them. The URL is user-editable, so values go through an allow-list.
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const filters: EventListFilters = {
    status: others.includes(status as EventStatus)
      ? (status as EventStatus)
      : '',
    search: (params.get('q') ?? '').slice(0, 100),
    page: pageParam(params.get('page')),
  }
  const askedView = params.get('view')
  // The card on show stays through a new page, tab or search
  function show(next: EventListFilters, nextView: View) {
    setParams(
      listParams({
        view: nextView,
        q: next.search,
        status: nextView === 'all' && next.status,
        page: next.page,
        selected,
      }),
    )
  }

  // The page in the URL belongs to the tab on show; the other tab is asked
  // for its first page only, for its count
  const queued = useEventList(scope, {
    statuses: queue.statuses,
    search: filters.search,
    page: askedView === 'all' ? 1 : filters.page,
    ordering: 'listed',
  })
  const loaded = queued.data?.results ?? []
  const hidden = approval?.hidden
  const waiting = hidden ? loaded.filter(({ id }) => !hidden.has(id)) : loaded
  const waitingCount =
    (queued.data?.count ?? 0) - (loaded.length - waiting.length)
  const view: View =
    askedView === 'queue' || askedView === 'all'
      ? askedView
      : queued.data && waitingCount === 0
        ? 'all'
        : 'queue'
  const all = useEventList(scope, {
    statuses: filters.status ? [filters.status] : others,
    search: filters.search,
    page: view === 'all' ? filters.page : 1,
    ordering: '-listed',
  })
  const list = view === 'queue' ? waiting : (all.data?.results ?? [])
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (e) => e.id,
  )

  // After a decision the next listing opens (the one below, else above), in
  // place, so Back on a phone returns to the list rather than to the last one
  function moveOn(decided: EventItem) {
    const ids = waiting.map(({ id }) => id)
    const at = ids.indexOf(decided.id)
    select(ids[at + 1] ?? ids[at - 1] ?? null, { replace: true })
    return Math.max(0, waitingCount - 1)
  }
  const review: ReviewHandlers | undefined = approval && {
    approve: (event) =>
      approval.start(event, moveOn(event), () =>
        select(event.id, { replace: true }),
      ),
    sentBack: (event) => {
      const left = moveOn(event)
      toast.success(`${event.title} was sent back`, {
        description:
          left > 0 ? `${plural(left, 'listing')} left to review` : '',
      })
    },
  }
  const current = view === 'queue' ? queued : all
  const loading = queued.isPending || current.isPending

  const controls = (
    <div className="flex flex-col gap-3">
      <ViewTabs
        label="Events"
        tabs={[
          { value: 'queue', label: queue.label, count: waitingCount },
          { value: 'all', label: 'All events', count: all.data?.count ?? 0 },
        ]}
        current={view}
        onChange={(next) => show({ ...filters, page: 1 }, next)}
      />
      <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
        <SearchForm
          id={`${scope}-event-search`}
          label="Search events"
          placeholder="Search title or description…"
          value={filters.search}
          onSearch={(search) => show({ ...filters, search, page: 1 }, view)}
        />
        {view === 'all' && (
          <>
            <label htmlFor={`${scope}-event-status`} className="sr-only">
              Status
            </label>
            <NativeSelect
              id={`${scope}-event-status`}
              className="sm:w-52 lg:w-full"
              value={filters.status}
              onChange={(e) =>
                show(
                  {
                    ...filters,
                    status: e.target.value as EventStatus | '',
                    page: 1,
                  },
                  'all',
                )
              }
            >
              <option value="">All statuses</option>
              {others.map((status) => (
                <option key={status} value={status}>
                  {EVENT_STATUS[status].label}
                </option>
              ))}
            </NativeSelect>
          </>
        )}
      </div>
    </div>
  )

  const listBody =
    view === 'queue' ? (
      <>
        {waiting.length > 0 ? (
          <EventTable
            list={waiting}
            selected={selected}
            onSelect={select}
            review={scope}
          />
        ) : (
          <p className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
            <span className="block font-display text-lg text-foreground">
              {queue.empty}
            </span>
            {filters.search ? queue.noMatch : queue.emptyBody}
          </p>
        )}
        {queued.data && (
          <Pagination
            page={filters.page}
            count={queued.data.count}
            hasPrevious={Boolean(queued.data.previous)}
            hasNext={Boolean(queued.data.next)}
            onPage={(page) => show({ ...filters, page }, 'queue')}
          />
        )}
      </>
    ) : all.data && all.data.results.length > 0 ? (
      <>
        <EventTable
          list={all.data.results}
          selected={selected}
          onSelect={select}
          dimmed={all.isPlaceholderData}
        />
        <Pagination
          page={filters.page}
          count={all.data.count}
          hasPrevious={Boolean(all.data.previous)}
          hasNext={Boolean(all.data.next)}
          onPage={(page) => show({ ...filters, page }, 'all')}
        />
      </>
    ) : scope === 'organizer' &&
      waitingCount === 0 &&
      !filters.search &&
      !filters.status ? (
      <EmptyState
        title="No events yet"
        body="Create your first event. An admin reviews it before it goes on sale."
      />
    ) : (
      <EmptyState
        title="No events match"
        body="Try another status or search."
      />
    )

  if (current.error)
    return (
      <>
        {controls}
        <Notice tone="error">{current.error.message}</Notice>
      </>
    )
  if (loading)
    return (
      <>
        {controls}
        <LoadingBlock label="Loading events" className="h-64" />
      </>
    )
  return (
    <Workbench
      panelKey={selected}
      label="Event"
      panelClassName="lg:w-[420px] lg:shrink-0 xl:w-[560px]"
      open={open}
      onBack={close}
      backLabel={queue.back}
      panel={
        chosen && (
          <EventPanel
            key={chosen.id}
            event={chosen}
            scope={scope}
            review={review}
          />
        )
      }
      list={
        <>
          {controls}
          {listBody}
        </>
      }
    />
  )
}

// `review` adds what matters in a queue: how long a listing has waited (or
// when it was sent back), who listed it (for admins), and whether it's an
// on-sale event whose buyers are waiting too
function EventTable({
  list,
  selected,
  onSelect,
  dimmed = false,
  review = false,
}: {
  list: EventItem[]
  selected: string | null
  onSelect: (id: string) => void
  dimmed?: boolean
  review?: Scope | false
}) {
  return (
    <TableFrame dimmed={dimmed}>
      <thead>
        <tr>
          <th scope="col">Event</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {list.map((event) => {
          const status = EVENT_STATUS[event.status]
          return (
            <tr
              key={event.id}
              className={event.id === selected ? SELECTED_ROW : ''}
            >
              <EventTitleCell event={event} onSelect={() => onSelect(event.id)}>
                {review && <ReviewFacts event={event} scope={review} />}
              </EventTitleCell>
              <td>
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              </td>
            </tr>
          )
        })}
      </tbody>
    </TableFrame>
  )
}

function ReviewFacts({ event, scope }: { event: EventItem; scope: Scope }) {
  const held = event.tickets_held ?? 0
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
      <span className="text-muted-foreground">
        <span className="font-semibold text-foreground">
          {event.status === 'rejected' && event.sent_back_at
            ? `Sent back ${formatDay(event.sent_back_at)}`
            : `Waiting ${waitedFor(event.updated_at)}`}
        </span>
        {scope === 'admin' &&
          event.organizer_name &&
          ` · ${event.organizer_name}`}
      </span>
      {held > 0 && (
        <span className="rounded-full bg-foreground px-2 py-0.5 text-xs font-semibold text-background">
          Edited · {plural(held, 'ticket')} sold
        </span>
      )}
    </span>
  )
}
