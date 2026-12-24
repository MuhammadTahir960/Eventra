import type { UseQueryResult } from '@tanstack/react-query'

// Nothing to show: the first load failed, or it's waiting for a connection.
// A failed refresh doesn't count, so what's on the page stays there.
export function failedToLoad<Query extends UseQueryResult>(
  query: Query,
): query is Extract<Query, { isLoadingError: true }> {
  return query.isLoadingError || (query.isPending && query.isPaused)
}
