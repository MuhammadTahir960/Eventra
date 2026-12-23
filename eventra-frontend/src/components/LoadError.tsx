import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { errorMessage } from '@/lib/api-client'
import { Notice } from './Notice'

// Shown when failedToLoad() says a page or a part of it has nothing to show
export function LoadError({
  query,
  fallback = 'This could not be loaded.',
  className,
  children,
}: {
  query: Pick<UseQueryResult, 'error' | 'isPaused'> & {
    refetch: () => unknown
  }
  fallback?: string
  className?: string
  // Another way on, after "Try again"
  children?: ReactNode
}) {
  if (query.isPaused)
    return (
      <Notice tone="warning" className={className}>
        You’re offline. This will load when you reconnect.
      </Notice>
    )
  return (
    <Notice tone="error" className={className}>
      {/* The button says it */}
      {errorMessage(query.error, fallback).replace(
        / Please try again( in a moment)?\.$/,
        '',
      )}{' '}
      <button
        type="button"
        className="font-medium underline"
        onClick={() => void query.refetch()}
      >
        Try again
      </button>
      {children}
    </Notice>
  )
}
