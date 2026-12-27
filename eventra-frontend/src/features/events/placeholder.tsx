import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { LoadError } from '@/components/LoadError'
import { isNotFound } from '@/lib/api-client'
import { failedToLoad } from '@/lib/failed-to-load'
import { isUuid } from '@/lib/ids'
import { EventNotFound } from './components/EventNotFound'

// What a page about one event shows until it can show the event: no such event,
// a failure, or loading. Null once there is something to show.
export function eventPlaceholder(
  id: string | undefined,
  query: UseQueryResult,
  {
    refused,
    fallback,
    errorClass,
    loading = null,
  }: {
    // Someone else's event, on a page that is only for its own people
    refused?: boolean
    fallback?: string
    errorClass?: string
    loading?: ReactNode
  },
): ReactNode {
  // Malformed ids never reach the API; the query is disabled for them
  if (!isUuid(id) || isNotFound(query.error) || refused)
    return <EventNotFound />
  if (failedToLoad(query))
    return (
      <div className={errorClass}>
        <LoadError query={query} fallback={fallback} />
      </div>
    )
  return query.isPending ? loading : null
}
