import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

// Placeholder while content loads; screen readers announce `label`. One grey
// block, or the shapes given as children
export function LoadingBlock({
  label,
  className,
  children,
  ...props
}: { label: string } & ComponentProps<'div'>) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={
        children
          ? className
          : cn('animate-pulse rounded-lg bg-muted', className)
      }
      {...props}
    >
      {children}
    </div>
  )
}
