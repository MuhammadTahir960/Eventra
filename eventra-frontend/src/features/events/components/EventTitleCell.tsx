import type { ReactNode } from 'react'
import { formatDateTime } from '@/lib/format'
import type { EventItem } from '../types'
import { PostponedFrom } from './PostponedFrom'

// The title opens the event in the workbench panel; `children` adds a line of
// detail under it
export function EventTitleCell({
  event,
  onSelect,
  children,
}: {
  event: EventItem
  onSelect: () => void
  children?: ReactNode
}) {
  return (
    <td className="sm:min-w-64">
      <button type="button" onClick={onSelect} className="row-button">
        {event.title}
      </button>
      {children}
      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="tabular text-caption text-muted-foreground">
          {formatDateTime(event.start_datetime, event.time_zone)}
        </span>
        <PostponedFrom event={event} />
      </span>
    </td>
  )
}
