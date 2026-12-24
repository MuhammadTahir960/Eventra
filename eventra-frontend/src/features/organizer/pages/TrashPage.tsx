import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { EmptyState } from '@/components/EmptyState'
import { LoadingBlock } from '@/components/LoadingBlock'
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
import { listParams, type Page } from '@/lib/pagination'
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
      error={
        remove.isError &&
        errorMessage(remove.error, `${name} could not be deleted.`)
      }
    />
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

type TableProps<T> = {
  list: T[]
  selected: string | null
  onSelect: (id: string) => void
  dimmed: boolean
}

function TrashList<T extends { id: string }>({
  query,
  page,
  view,
  noun,
  empty,
  table: Table,
  panel,
}: {
  query: UseQueryResult<Page<T>>
  page: number
  // `?view=`, which page links keep
  view?: 'venues'
  noun: 'event' | 'venue'
  empty: { title: string; turn: string; body: string }
  table: (props: TableProps<T>) => ReactNode
  panel: (item: T) => ReactNode
}) {
  const [, setParams] = useSearchParams()
  const list = query.data?.results ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (item) => item.id,
  )

  if (failedToLoad(query)) return <LoadError query={query} />
  if (query.isPending)
    return <LoadingBlock label={`Loading deleted ${noun}s`} className="h-64" />
  if (list.length === 0) return <EmptyState outline="rows" {...empty} />
  return (
    <Workbench
      panelKey={selected}
      label={`Deleted ${noun}`}
      open={open}
      onBack={close}
      backLabel="Trash"
      panel={chosen && panel(chosen)}
      list={
        <>
          <Table
            list={list}
            selected={selected}
            onSelect={select}
            dimmed={query.isPlaceholderData}
          />
          <Pagination
            page={page}
            data={query.data}
            onPage={(next) =>
              // The card on show stays through a new page
              setParams(listParams({ view, page: next, selected }))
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
        <TrashList
          key="venues"
          query={venues}
          page={page}
          view="venues"
          noun="venue"
          empty={{
            title: 'No deleted',
            turn: 'venues.',
            body: 'Venues you move to the trash show up here.',
          }}
          table={VenueTable}
          panel={(venue) => <VenueTrashPanel venue={venue} />}
        />
      ) : (
        <TrashList
          key="events"
          query={events}
          page={page}
          noun="event"
          empty={{
            title: 'The trash is',
            turn: 'empty.',
            body: 'Cancelled and completed events you delete show up here.',
          }}
          table={EventTable}
          panel={(event) => <EventTrashPanel event={event} />}
        />
      )}
    </div>
  )
}
