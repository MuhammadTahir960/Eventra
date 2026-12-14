import type { ReactNode } from 'react'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { cn } from '@/lib/utils'
import type { SeatMapData } from '../types'

// What an event's map shows until it can show the map: loading, a failure, or
// no seats yet. Null once there is a map to show.
export function eventMapPlaceholder(
  seats: { isPending: boolean; isError: boolean },
  data: SeatMapData | undefined,
  className: string,
): ReactNode {
  if (seats.isPending)
    return (
      <LoadingBlock
        label="Loading the seat map"
        className={cn('rounded-2xl', className)}
      />
    )
  if (seats.isError || !data)
    return <Notice tone="error">The seat map could not be loaded.</Notice>
  if (data.seats.length === 0)
    return (
      <Notice>
        This event has no seats yet, so there’s no seat map to show.
      </Notice>
    )
  return null
}
