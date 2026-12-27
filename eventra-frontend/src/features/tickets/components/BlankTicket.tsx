import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const EDGE = 'border-[1.5px] border-dashed border-hairline-strong'

// My tickets with nothing on it: the shelf as it will look, one ticket open
// with a made-up code, and the next ones fading out beside it (below, on phones)
export function BlankTicket({
  title,
  turn,
  body,
  action,
}: {
  title: string
  // The title's last words, in the serif italic
  turn: string
  body?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-2 lg:h-120 lg:flex-row lg:gap-2.5">
      <div
        className={cn(
          EDGE,
          'grid flex-1 rounded-card bg-card/60 lg:grid-cols-[1fr_250px] lg:rounded-card-lg',
        )}
      >
        <div className="p-6 lg:self-end lg:p-12">
          <h2 className="font-display text-[30px] leading-[1.05] sm:text-4xl sm:leading-[1.05]">
            {title} <span className="font-turn">{turn}</span>
          </h2>
          {body && (
            <p className="mt-2.5 max-w-[44ch] text-balance text-muted-foreground">
              {body}
            </p>
          )}
          {action && <div className="mt-5">{action}</div>}
        </div>
        <div
          aria-hidden
          className="grid place-items-center border-dashed border-hairline-strong p-7 max-lg:border-t-[1.5px] lg:border-l-[1.5px]"
        >
          <div className="grid size-32 grid-cols-5 gap-1.5">
            {Array.from({ length: 25 }, (_, index) => (
              <span
                key={index}
                className={cn(
                  'rounded',
                  index % 3 === 0 || index === 6 ? 'bg-flame/55' : 'bg-ink/10',
                )}
              />
            ))}
          </div>
        </div>
      </div>
      {['', 'opacity-65', 'opacity-35'].map((fade) => (
        <div
          key={fade}
          aria-hidden
          className={cn(
            EDGE,
            'flex items-center justify-between rounded-card-sm px-5 py-3.5 lg:w-23 lg:flex-col lg:rounded-card-lg lg:px-0 lg:py-6.5',
            fade,
          )}
        >
          <span className="size-8 rounded-md bg-ink/10" />
          <span className="h-2.5 w-6.5 rounded-md bg-ink/10" />
        </div>
      ))}
    </div>
  )
}
