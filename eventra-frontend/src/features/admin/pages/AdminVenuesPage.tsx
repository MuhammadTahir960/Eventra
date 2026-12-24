import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { EmptyState } from '@/components/EmptyState'
import { ImageWithFallback } from '@/components/ImageWithFallback'
import { LoadingBlock } from '@/components/LoadingBlock'
import { PageHeader } from '@/components/PageHeader'
import { Facts, Workbench } from '@/components/Workbench'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { useVenues } from '@/features/catalog/hooks'
import type { Venue } from '@/features/catalog/types'
import { useVenueLayouts } from '@/features/seating/hooks'
import { errorMessage } from '@/lib/api-client'
import { countryName } from '@/lib/format'
import { useSelection } from '@/lib/use-selection'
import { usePageTitle } from '@/lib/use-page-title'
import { VenueTable } from '../components/VenueTable'
import { useTrashVenue } from '../api'

function NoPhoto({ text }: { text: string }) {
  return (
    <span className="grid size-full place-items-center text-sm text-muted-foreground">
      {text}
    </span>
  )
}

// Refused while the venue has events that haven't finished; the server says how many
function MoveToTrashButton({
  venue,
  onDone,
}: {
  venue: Venue
  onDone: () => void
}) {
  const [open, setOpen] = useState(false)
  const trash = useTrashVenue()

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) trash.reset()
      }}
      trigger={<Button variant="destructive">Move to trash</Button>}
      title={`Move ${venue.name} to the trash?`}
      description="It leaves the venue list and new events can’t choose it. Restore it from the Trash to bring it back with its seat maps."
      confirmLabel="Move to trash"
      destructive
      pending={trash.isPending}
      onConfirm={() =>
        trash.mutate(venue.id, {
          onSuccess: () => {
            setOpen(false)
            onDone()
            toast.success('Moved to the trash', { description: venue.name })
          },
        })
      }
      error={
        trash.isError &&
        errorMessage(trash.error, 'The venue could not be moved.')
      }
    />
  )
}

function VenuePanel({
  venue,
  onTrashed,
}: {
  venue: Venue
  onTrashed: () => void
}) {
  const layouts = useVenueLayouts(venue.id)
  return (
    <>
      <div className="aspect-[16/9] overflow-hidden rounded-2xl bg-muted">
        {venue.photo ? (
          <ImageWithFallback
            src={venue.photo}
            alt=""
            fallback={<NoPhoto text="Photo missing, upload it again" />}
            className="size-full object-cover"
          />
        ) : (
          <NoPhoto text="No photo yet" />
        )}
      </div>
      <h2 className="font-display text-[26px] leading-tight">{venue.name}</h2>
      <Facts
        items={[
          ['Address', venue.address || '—'],
          ['City', `${venue.city}, ${countryName(venue.country)}`],
          ['Time zone', venue.time_zone],
          ['Seats', venue.capacity.toLocaleString()],
        ]}
      />
      <div className="flex flex-col gap-1.5">
        <h3 className="text-[13px] font-semibold">Seat maps</h3>
        {layouts.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            None yet, so this venue can’t hold events.
          </p>
        )}
        <ul className="flex flex-col">
          {layouts.data?.map((layout) => (
            <li
              key={layout.id}
              className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0"
            >
              <span className="font-semibold">{layout.name}</span>
              <span className="tabular text-sm text-muted-foreground">
                {layout.seat_total.toLocaleString()} places
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <ButtonLink variant="primary" to={`/admin/venues/${venue.id}`}>
          Edit venue
        </ButtonLink>
        <MoveToTrashButton venue={venue} onDone={onTrashed} />
      </div>
    </>
  )
}

export function AdminVenuesPage() {
  usePageTitle('Venues')
  const venues = useVenues()
  const list = venues.data?.list ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (v) => v.id,
  )

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Venues"
        description="A venue's photo appears on every event held there that has no photo of its own."
        actions={
          <ButtonLink variant="outline" to="/admin/venues/new">
            Add venue
          </ButtonLink>
        }
      />
      {failedToLoad(venues) ? (
        <LoadError query={venues} />
      ) : venues.isPending ? (
        <LoadingBlock label="Loading venues" className="h-64" />
      ) : list.length === 0 ? (
        <EmptyState
          outline="rows"
          title="No venues"
          turn="yet."
          body="Add a venue and its seat map so organizers can list events there."
        />
      ) : (
        <Workbench
          panelKey={selected}
          label="Venue"
          open={open}
          onBack={close}
          backLabel="Venues"
          panel={chosen && <VenuePanel venue={chosen} onTrashed={close} />}
          list={
            <VenueTable list={list} selected={selected} onSelect={select} />
          }
        />
      )}
    </div>
  )
}
