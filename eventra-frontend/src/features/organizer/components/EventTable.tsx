import { StatusBadge } from '@/components/StatusBadge'
import { TableFrame } from '@/components/TableFrame'
import type { Scope } from '@/features/dashboards/api'
import { EventTitleCell } from '@/features/events/components/EventTitleCell'
import { EVENT_STATUS } from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import { formatDay, plural, waitedFor } from '@/lib/format'
import { SELECTED_ROW } from '@/lib/use-selection'

// A list of events to pick one from: the events workbench and the Trash.
// `review` adds what matters in a queue: how long a listing has waited (or
// when it was sent back), who listed it (for admins), and whether it's an
// on-sale event whose buyers are waiting too
export function EventTable({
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
