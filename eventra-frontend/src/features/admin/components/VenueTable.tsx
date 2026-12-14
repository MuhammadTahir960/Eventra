import { TableFrame } from '@/components/TableFrame'
import type { Venue } from '@/features/catalog/types'
import { countryName } from '@/lib/format'
import { SELECTED_ROW } from '@/lib/use-selection'

// A list of venues to pick one from: the Venues page and the admin Trash
export function VenueTable({
  venues,
  selected,
  onSelect,
  dimmed = false,
}: {
  venues: Venue[]
  selected: string | null
  onSelect: (id: string) => void
  dimmed?: boolean
}) {
  return (
    <TableFrame dimmed={dimmed}>
      <thead>
        <tr>
          <th scope="col">Venue</th>
          <th scope="col" className="num">
            Seats
          </th>
        </tr>
      </thead>
      <tbody>
        {venues.map((venue) => (
          <tr
            key={venue.id}
            className={venue.id === selected ? SELECTED_ROW : ''}
          >
            <td className="min-w-56">
              <button
                type="button"
                onClick={() => onSelect(venue.id)}
                className="row-button"
              >
                {venue.name}
              </button>
              <span className="block text-[13px] text-muted-foreground">
                {venue.city}, {countryName(venue.country)}
              </span>
            </td>
            <td className="num tabular">{venue.capacity.toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  )
}
