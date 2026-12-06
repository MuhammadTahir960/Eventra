import { EmptyState } from '@/components/EmptyState'
import { ImageWithFallback } from '@/components/ImageWithFallback'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { TableFrame } from '@/components/TableFrame'
import { Facts, Workbench } from '@/components/Workbench'
import { ButtonLink } from '@/components/ui/button-link'
import { useVenues } from '@/features/catalog/hooks'
import type { Venue } from '@/features/catalog/types'
import { VenueMapPreview } from '@/features/seating/components/VenueMapPreview'
import { useVenueTemplate } from '@/features/seating/hooks'
import { countryName } from '@/lib/format'
import { SELECTED_ROW, useSelection } from '@/lib/use-selection'
import { usePageTitle } from '@/lib/use-page-title'

function NoPhoto({ text }: { text: string }) {
  return (
    <span className="grid size-full place-items-center text-sm text-muted-foreground">
      {text}
    </span>
  )
}

function VenuePanel({ venue }: { venue: Venue }) {
  const template = useVenueTemplate(venue.id)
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
      {template.data && template.data.length > 0 && (
        <VenueMapPreview seats={template.data} shape={venue.layout_shape} />
      )}
      <ButtonLink
        variant="primary"
        to={`/admin/venues/${venue.id}`}
        className="self-start"
      >
        Edit venue
      </ButtonLink>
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
        description="Venue photos appear on every event held there, so a good photo matters."
        actions={
          <ButtonLink variant="outline" to="/admin/venues/new">
            Add venue
          </ButtonLink>
        }
      />
      {venues.isError ? (
        <Notice tone="error">{venues.error.message}</Notice>
      ) : venues.isPending ? (
        <LoadingBlock label="Loading venues" className="h-64" />
      ) : list.length === 0 ? (
        <EmptyState
          title="No venues yet"
          body="Add a venue and its seat map so organizers can list events there."
        />
      ) : (
        <Workbench
          panelKey={selected}
          label="Venue"
          open={open}
          onBack={close}
          backLabel="Venues"
          panel={chosen && <VenuePanel venue={chosen} />}
          list={
            <TableFrame>
              <thead>
                <tr>
                  <th scope="col">Venue</th>
                  <th scope="col" className="num">
                    Seats
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((venue) => (
                  <tr
                    key={venue.id}
                    className={venue.id === selected ? SELECTED_ROW : ''}
                  >
                    <td className="min-w-56">
                      <button
                        type="button"
                        onClick={() => select(venue.id)}
                        className="row-button"
                      >
                        {venue.name}
                      </button>
                      <span className="block text-[13px] text-muted-foreground">
                        {venue.city}, {countryName(venue.country)}
                      </span>
                    </td>
                    <td className="num tabular">
                      {venue.capacity.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
          }
        />
      )}
    </div>
  )
}
