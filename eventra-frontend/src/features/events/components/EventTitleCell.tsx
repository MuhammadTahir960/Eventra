import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formatDateTime } from '@/lib/format'
import type { EventItem } from '../types'
import { PostponedFrom } from './PostponedFrom'

// `linked={false}` for deleted events, whose public page is a 404; with
// `onSelect` the title opens the event in a workbench panel instead;
// `children` adds a line of detail under the title
export function EventTitleCell({
  event,
  linked = true,
  onSelect,
  children,
}: {
  event: EventItem
  linked?: boolean
  onSelect?: () => void
  children?: ReactNode
}) {
  return (
    <td className="sm:min-w-64">
      {onSelect ? (
        <button type="button" onClick={onSelect} className="row-button">
          {event.title}
        </button>
      ) : linked ? (
        <Link
          to={`/events/${event.id}`}
          className="font-medium underline-offset-4 hover:underline"
        >
          {event.title}
        </Link>
      ) : (
        <span className="font-medium">{event.title}</span>
      )}
      {children}
      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="tabular text-[13px] text-muted-foreground">
          {formatDateTime(event.start_datetime, event.time_zone)}
        </span>
        <PostponedFrom event={event} />
      </span>
    </td>
  )
}
