import { SentBackNotice } from '@/features/events/components/SentBackNotice'
import { Menu } from '@base-ui/react/menu'
import { MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import {
  menuItemClass,
  menuPopupClass,
  menuSeparatorClass,
} from '@/components/AccountMenu'
import { ImageWithFallback } from '@/components/ImageWithFallback'
import { StatusBadge } from '@/components/StatusBadge'
import { useAuth } from '@/features/auth/auth-store'
import { RetryRefundsButton } from '@/features/admin/components/RetryRefundsButton'
import { PAYOUT_LABEL } from '@/features/dashboards/constants'
import {
  EVENT_STATUS,
  TERMINAL,
  ownsEvent,
  cancelLabel,
  hasEnded,
} from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import { errorMessage } from '@/lib/api-client'
import {
  formatDateTime,
  formatDateTimeZoned,
  formatDay,
  formatMoney,
} from '@/lib/format'
import {
  type EventSales,
  useEventSales,
  useMoveToTrash,
  useRestoreEvent,
} from '../api'
import { canPostpone, canRunLate } from '../running-late'
import { cn } from '@/lib/utils'
import { Facts, KeyFigure } from '@/components/Workbench'
import { EventSeatMap } from '@/features/seating/components/EventSeatMap'
import { Segmented } from '@/components/Segmented'
import type { Scope } from '@/features/dashboards/api'
import { doorIsOpen, doorPath, salesPath } from '@/features/dashboards/paths'
import { toCents } from '@/lib/money'
import { RunningLateButton, PostponeButton } from './EventDateDialogs'
import { CancelEventButton } from './CancelEventButton'
import { ReviewActions, type ReviewHandlers } from './ReviewActions'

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
export function EventPanel({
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
  const kept = data?.tickets_kept ?? 0
  const hasBuyers = kept > 0
  // A cancelled event has none left, so it shows what it had sold
  const cancelled = event.status === 'cancelled'
  const pending = event.status === 'pending_approval'
  const line = statusLine(event, scope)
  const reviewing = scope === 'admin' && pending
  // Editing is owner-only on the server: admins edit only Eventra's own events
  const editable =
    !terminal &&
    (scope === 'admin'
      ? ownsEvent(event, user)
      : event.event_type !== 'sports_match')
  // Once it's over, only an admin can take the money back from its organizer
  const cancellable =
    !(scope === 'organizer' && hasBuyers && hasEnded(event)) &&
    (event.status === 'approved' ||
      event.status === 'rejected' ||
      (pending && (scope === 'organizer' || hasBuyers)))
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
  // The event's seat map: admins see it as set up, its organizer closes seats on it
  const [tab, setTab] = useState<'details' | 'map'>('details')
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
                    <Menu.Separator className={menuSeparatorClass} />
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
      {(scope === 'admin' || !terminal) && (
        <Segmented
          look="underline"
          label="Event"
          options={[
            { value: 'details', label: 'Details' },
            { value: 'map', label: 'Seat map' },
          ]}
          current={tab}
          onChange={setTab}
        />
      )}
      {tab === 'map' ? (
        <EventSeatMap eventId={event.id} currency={event.currency} />
      ) : (
        <>
          <Facts
            className="sm:grid-cols-[max-content_minmax(0,1fr)]"
            items={[
              [
                'When',
                formatDateTimeZoned(event.start_datetime, event.time_zone),
              ],
              ['Where', venue ? `${venue.name}, ${venue.city}` : '—'],
            ]}
          />
          {data && data.tiers.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {data.tiers.map((tier) => (
                <li
                  key={tier.name}
                  className="rounded-full border border-border px-3 py-1 text-caption"
                >
                  {tier.name}{' '}
                  <span className="tabular font-semibold">
                    {formatMoney(tier.price, data.currency)}
                  </span>
                  {sold > 0 && (
                    <span className="tabular text-muted-foreground">
                      {' '}
                      · {cancelled ? tier.sold : tier.kept} of {tier.capacity}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {event.description && <Description text={event.description} />}
          {event.photo && (
            <ImageWithFallback
              src={event.photo}
              alt={`Photo for ${event.title}`}
              loading="lazy"
              fallback={
                <p className="text-sm text-muted-foreground">
                  The photo could not be loaded.
                </p>
              }
              className="aspect-video w-full rounded-2xl bg-muted object-cover"
            />
          )}

          {event.status === 'rejected' && (
            <div className="flex flex-col gap-2">
              <SentBackNotice event={event} />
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
              value={`${(cancelled ? sold : kept).toLocaleString()} / ${data.capacity.toLocaleString()}`}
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
        </>
      )}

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
        : [
            [
              'Sales after refunds',
              formatMoney(
                (toCents(data.gross_revenue) - toCents(data.refunded)) / 100,
                data.currency,
              ),
            ],
          ]
  return event.status === 'approved' && event.door_opens_at
    ? [
        ...money,
        ['Door opens', formatDateTime(event.door_opens_at, event.time_zone)],
      ]
    : money
}
