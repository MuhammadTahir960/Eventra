import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { StatusBadge } from '@/components/StatusBadge'
import { TableFrame } from '@/components/TableFrame'
import { Facts, Workbench } from '@/components/Workbench'
import { Button } from '@/components/ui/button'
import { EventTitleCell } from '@/features/events/components/EventTitleCell'
import { EVENT_STATUS } from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import { errorMessage } from '@/lib/api-client'
import { formatDateTime } from '@/lib/format'
import { pageParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { SELECTED_ROW, useSelection } from '@/lib/use-selection'
import { usePageTitle } from '@/lib/use-page-title'
import { useDeleteForever, useRestoreEvent, useTrashedEvents } from '../api'

function DeleteForeverButton({ event }: { event: EventItem }) {
  const [open, setOpen] = useState(false)
  const remove = useDeleteForever()

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) remove.reset()
      }}
      trigger={<Button variant="destructive">Delete forever</Button>}
      title="Delete forever?"
      description={
        <>
          <strong className="font-medium text-foreground">{event.title}</strong>{' '}
          will be gone for good. An event that sold tickets can't be deleted:
          its bookings and payments are kept.
        </>
      }
      confirmLabel="Delete forever"
      destructive
      pending={remove.isPending}
      onConfirm={() =>
        remove.mutate(event.id, {
          onSuccess: () => {
            setOpen(false)
            toast.success('Event deleted forever')
          },
        })
      }
    >
      {remove.isError && (
        <Notice tone="error">
          {errorMessage(remove.error, 'The event could not be deleted.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

function TrashPanel({ event, venue }: { event: EventItem; venue: string }) {
  const restore = useRestoreEvent()
  const status = EVENT_STATUS[event.status]
  return (
    <>
      <StatusBadge tone={status.tone} className="self-start">
        {status.label}
      </StatusBadge>
      <h2 className="font-display text-[26px] leading-tight">{event.title}</h2>
      <Facts
        items={[
          ['Was on', formatDateTime(event.start_datetime, event.time_zone)],
          ['Venue', venue || '—'],
        ]}
      />
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <Button
          variant="primary"
          disabled={restore.isPending}
          onClick={() =>
            restore.mutate(event.id, {
              onSuccess: () =>
                toast.success('Event restored', { description: event.title }),
              onError: (caught) =>
                toast.error(
                  errorMessage(caught, 'The event could not be restored.'),
                ),
            })
          }
        >
          Restore
        </Button>
        <DeleteForeverButton event={event} />
      </div>
      <p className="text-sm text-muted-foreground">
        Restoring brings it back as it was. Deleting forever is refused while
        bookings, tickets or payouts still point at it.
      </p>
    </>
  )
}

// Shared by both workspaces: the backend returns an organizer's own deleted
// events and every deleted event to an admin
export function TrashPage() {
  usePageTitle('Trash')
  const [params, setParams] = useSearchParams()
  const page = pageParam(params.get('page'))
  const events = useTrashedEvents(page)
  const list = events.data?.results ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (e) => e.id,
  )
  const venueOf = (event: EventItem) => {
    const { venue } = event
    return venue ? `${venue.name}, ${venue.city}` : ''
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Trash"
        description="Deleted events. Restore one to bring it back, or delete it forever if it never sold a ticket."
      />

      {events.isError ? (
        <Notice tone="error">{events.error.message}</Notice>
      ) : events.isPending ? (
        <LoadingBlock label="Loading deleted events" className="h-64" />
      ) : list.length === 0 ? (
        <EmptyState
          title="Trash is empty"
          body="Cancelled and completed events you delete show up here."
        />
      ) : (
        <Workbench
          panelKey={selected}
          label="Deleted event"
          open={open}
          onBack={close}
          backLabel="Trash"
          panel={
            chosen && <TrashPanel event={chosen} venue={venueOf(chosen)} />
          }
          list={
            <>
              <TableFrame dimmed={events.isPlaceholderData}>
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
                        <EventTitleCell
                          event={event}
                          onSelect={() => select(event.id)}
                        />
                        <td>
                          <StatusBadge tone={status.tone}>
                            {status.label}
                          </StatusBadge>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </TableFrame>
              <Pagination
                page={page}
                count={events.data.count}
                hasPrevious={Boolean(events.data.previous)}
                hasNext={Boolean(events.data.next)}
                onPage={(next) =>
                  // The card on show stays through a new page
                  setParams(listParams({ page: next, selected }))
                }
              />
            </>
          }
        />
      )}
    </div>
  )
}
