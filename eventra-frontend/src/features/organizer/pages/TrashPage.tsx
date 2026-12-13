import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { UseMutationResult } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { StatusBadge } from '@/components/StatusBadge'
import { ViewTabs } from '@/components/ViewTabs'
import { Facts, Workbench } from '@/components/Workbench'
import { Button } from '@/components/ui/button'
import {
  useDeleteVenueForever,
  useRestoreVenue,
  useTrashedVenues,
} from '@/features/admin/api'
import { VenueTable } from '@/features/admin/components/VenueTable'
import { EventTable } from '../components/EventTable'
import { useAuth } from '@/features/auth/auth-store'
import type { Venue } from '@/features/catalog/types'
import { EVENT_STATUS } from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import { errorMessage } from '@/lib/api-client'
import { countryName, formatDateTime } from '@/lib/format'
import { pageParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { useSelection } from '@/lib/use-selection'
import { usePageTitle } from '@/lib/use-page-title'
import { useDeleteForever, useRestoreEvent, useTrashedEvents } from '../api'

type TrashMutation = UseMutationResult<unknown, Error, string>

function RestoreButton({
  id,
  name,
  restore,
}: {
  id: string
  name: string
  restore: TrashMutation
}) {
  return (
    <Button
      variant="primary"
      disabled={restore.isPending}
      onClick={() =>
        restore.mutate(id, {
          onSuccess: () => toast.success('Restored', { description: name }),
          onError: (caught) =>
            toast.error(errorMessage(caught, `${name} could not be restored.`)),
        })
      }
    >
      Restore
    </Button>
  )
}

function DeleteForeverButton({
  id,
  name,
  warning,
  remove,
}: {
  id: string
  name: string
  warning: string
  remove: TrashMutation
}) {
  const [open, setOpen] = useState(false)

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
          <strong className="font-medium text-foreground">{name}</strong> will
          be gone for good. {warning}
        </>
      }
      confirmLabel="Delete forever"
      destructive
      pending={remove.isPending}
      onConfirm={() =>
        remove.mutate(id, {
          onSuccess: () => {
            setOpen(false)
            toast.success('Deleted forever', { description: name })
          },
        })
      }
    >
      {remove.isError && (
        <Notice tone="error">
          {errorMessage(remove.error, `${name} could not be deleted.`)}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

function EventTrashPanel({ event }: { event: EventItem }) {
  const restore = useRestoreEvent()
  const remove = useDeleteForever()
  const status = EVENT_STATUS[event.status]
  const { venue } = event
  return (
    <>
      <StatusBadge tone={status.tone} className="self-start">
        {status.label}
      </StatusBadge>
      <h2 className="font-display text-[26px] leading-tight">{event.title}</h2>
      <Facts
        items={[
          ['Was on', formatDateTime(event.start_datetime, event.time_zone)],
          ['Venue', venue ? `${venue.name}, ${venue.city}` : '—'],
        ]}
      />
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <RestoreButton id={event.id} name={event.title} restore={restore} />
        <DeleteForeverButton
          id={event.id}
          name={event.title}
          warning="An event that sold tickets can't be deleted: its bookings and payments are kept."
          remove={remove}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Restoring brings it back as it was. Deleting forever is refused while
        bookings, tickets or payouts still point at it.
      </p>
    </>
  )
}

function VenueTrashPanel({ venue }: { venue: Venue }) {
  const restore = useRestoreVenue()
  const remove = useDeleteVenueForever()
  return (
    <>
      <h2 className="font-display text-[26px] leading-tight">{venue.name}</h2>
      <Facts
        items={[
          ['Deleted', formatDateTime(venue.updated_at)],
          ['City', `${venue.city}, ${countryName(venue.country)}`],
          ['Seats', venue.capacity.toLocaleString()],
        ]}
      />
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <RestoreButton id={venue.id} name={venue.name} restore={restore} />
        <DeleteForeverButton
          id={venue.id}
          name={venue.name}
          warning="Its seat maps go with it. A venue that held events can't be deleted: it stays in the trash."
          remove={remove}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Restoring brings it back with its seat maps.
      </p>
    </>
  )
}

function EventTrash({
  events,
  page,
}: {
  events: ReturnType<typeof useTrashedEvents>
  page: number
}) {
  const [, setParams] = useSearchParams()
  const list = events.data?.results ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (e) => e.id,
  )

  if (events.isError)
    return <Notice tone="error">{events.error.message}</Notice>
  if (events.isPending)
    return <LoadingBlock label="Loading deleted events" className="h-64" />
  if (list.length === 0)
    return (
      <EmptyState
        title="Trash is empty"
        body="Cancelled and completed events you delete show up here."
      />
    )
  return (
    <Workbench
      panelKey={selected}
      label="Deleted event"
      open={open}
      onBack={close}
      backLabel="Trash"
      panel={chosen && <EventTrashPanel event={chosen} />}
      list={
        <>
          <EventTable
            list={list}
            selected={selected}
            onSelect={select}
            dimmed={events.isPlaceholderData}
          />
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
  )
}

function VenueTrash({
  venues,
  page,
}: {
  venues: ReturnType<typeof useTrashedVenues>
  page: number
}) {
  const [, setParams] = useSearchParams()
  const list = venues.data?.results ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (v) => v.id,
  )

  if (venues.isError)
    return <Notice tone="error">{venues.error.message}</Notice>
  if (venues.isPending)
    return <LoadingBlock label="Loading deleted venues" className="h-64" />
  if (list.length === 0)
    return (
      <EmptyState
        title="No deleted venues"
        body="Venues you move to the trash show up here."
      />
    )
  return (
    <Workbench
      panelKey={selected}
      label="Deleted venue"
      open={open}
      onBack={close}
      backLabel="Trash"
      panel={chosen && <VenueTrashPanel venue={chosen} />}
      list={
        <>
          <VenueTable
            venues={list}
            selected={selected}
            onSelect={select}
            dimmed={venues.isPlaceholderData}
          />
          <Pagination
            page={page}
            count={venues.data.count}
            hasPrevious={Boolean(venues.data.previous)}
            hasNext={Boolean(venues.data.next)}
            onPage={(next) =>
              setParams(listParams({ view: 'venues', page: next, selected }))
            }
          />
        </>
      }
    />
  )
}

// Shared by both workspaces: the backend returns an organizer's own deleted
// events and every deleted event to an admin, who also sees deleted venues
export function TrashPage() {
  usePageTitle('Trash')
  const [params, setParams] = useSearchParams()
  const isAdmin = useAuth().user?.role === 'admin'
  const page = pageParam(params.get('page'))
  const events = useTrashedEvents(page)
  const venues = useTrashedVenues(page, isAdmin)
  const view = isAdmin && params.get('view') === 'venues' ? 'venues' : 'events'

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Trash"
        description={
          isAdmin
            ? 'Deleted events and venues. Restore one to bring it back as it was.'
            : 'Deleted events. Restore one to bring it back, or delete it forever if it never sold a ticket.'
        }
      />
      {isAdmin && (
        <ViewTabs
          label="Trash"
          current={view}
          onChange={(next) =>
            setParams(listParams({ view: next === 'venues' && next }))
          }
          tabs={[
            {
              value: 'events',
              label: 'Events',
              count: events.data?.count ?? 0,
            },
            {
              value: 'venues',
              label: 'Venues',
              count: venues.data?.count ?? 0,
            },
          ]}
        />
      )}
      {view === 'venues' ? (
        <VenueTrash venues={venues} page={page} />
      ) : (
        <EventTrash events={events} page={page} />
      )}
    </div>
  )
}
