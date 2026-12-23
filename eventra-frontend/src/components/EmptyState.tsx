import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Widths of the outline's title and detail lines, so the rows don't look copied
const OUTLINE = [
  ['w-3/5', 'w-2/5'],
  ['w-2/5', 'w-1/4'],
  ['w-1/2', 'w-1/3'],
]
const BAR = 'block rounded-md bg-ink/10'

// An empty list is an invitation to act: say what's missing and what to do.
// Under it, `outline` shows a faint shape of the rows that will be there: plain
// rows, or events with a time and a photo. Without it, it's a message on a panel.
export function EmptyState({
  title,
  turn,
  body,
  action,
  outline,
  className,
}: {
  title: string
  // The title's last words, in the serif italic
  turn?: string
  body?: ReactNode
  action?: ReactNode
  outline?: 'rows' | 'events'
  className?: string
}) {
  return (
    <div className={cn(!outline && 'panel px-6 py-12', className)}>
      <div className="flex flex-col items-center pt-2 text-center">
        <h2 className="font-display text-[30px] leading-[1.05] wrap-anywhere sm:text-4xl sm:leading-[1.05]">
          {title}
          {turn && (
            <>
              {' '}
              <span className="font-turn">{turn}</span>
            </>
          )}
        </h2>
        {body && (
          <p className="mt-2.5 max-w-[44ch] text-balance text-muted-foreground">
            {body}
          </p>
        )}
        {action && (
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            {action}
          </div>
        )}
      </div>
      {outline && (
        <ul
          aria-hidden
          className="mt-6 rounded-t-3xl border border-b-0 border-border bg-card mask-b-from-0% mask-b-to-95%"
        >
          {OUTLINE.map(([title, detail]) => (
            <li
              key={title}
              className="flex items-center gap-5 border-b border-border p-4 last:border-b-0 sm:pl-6"
            >
              {outline === 'events' && (
                <span className={cn(BAR, 'h-3.5 w-11 max-sm:hidden')} />
              )}
              <span className="flex flex-1 flex-col gap-2.5">
                <span className={cn(BAR, 'h-5', title)} />
                <span className={cn(BAR, 'h-3', detail)} />
              </span>
              <span
                className={cn(
                  BAR,
                  outline === 'events'
                    ? 'h-20 w-24 rounded-xl sm:w-36'
                    : 'h-4 w-16',
                )}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
