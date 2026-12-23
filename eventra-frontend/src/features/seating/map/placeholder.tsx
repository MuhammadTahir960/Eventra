import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { LoadError } from '@/components/LoadError'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { failedToLoad } from '@/lib/failed-to-load'
import { cn } from '@/lib/utils'
import type { SeatMapData } from '../types'

// What an event's map shows until it can show the map: loading, a failure, or
// no seats yet. Null once there is a map to show.
export function eventMapPlaceholder(
  seats: UseQueryResult,
  data: SeatMapData | undefined,
  className: string,
): ReactNode {
  if (failedToLoad(seats))
    return (
      <LoadError query={seats} fallback="The seat map could not be loaded." />
    )
  if (seats.isPending || !data)
    return (
      <LoadingBlock
        label="Loading the seat map"
        className={cn('rounded-2xl', className)}
      />
    )
  if (data.seats.length === 0)
    return (
      <Notice>
        This event has no seats yet, so there’s no seat map to show.
      </Notice>
    )
  return null
}
