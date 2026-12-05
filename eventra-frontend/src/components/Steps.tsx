import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// A stepped form: the rail on the left (a progress line on phones) and one
// step at a time on the right. Steps already reached can be jumped back to.
export function Steps({
  title,
  steps,
  current,
  reached,
  onJump,
  note,
  children,
  footer,
}: {
  title: ReactNode
  steps: string[]
  current: number
  reached: number
  onJump: (step: number) => void
  note?: ReactNode
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <div className="flex flex-col gap-8 lg:flex-row lg:gap-10">
      <aside className="flex flex-col gap-4 lg:w-60 lg:shrink-0">
        <h1 className="font-display text-[clamp(2rem,4vw,2.5rem)] leading-[1.05]">
          {title}
        </h1>
        <ol className="hidden flex-col lg:flex">
          {steps.map((step, index) => {
            const done = index < reached && index !== current
            return (
              <li key={step}>
                <button
                  type="button"
                  disabled={index > reached}
                  onClick={() => onJump(index)}
                  aria-current={index === current ? 'step' : undefined}
                  className={cn(
                    'flex w-full items-center gap-3 py-2.5 text-left',
                    index === current
                      ? 'font-semibold'
                      : done
                        ? 'hover:underline'
                        : 'text-muted-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold',
                      index === current
                        ? 'bg-flame text-ink'
                        : done
                          ? 'bg-ink text-sand'
                          : 'border border-border',
                    )}
                  >
                    {done ? '✓' : index + 1}
                  </span>
                  {step}
                </button>
              </li>
            )
          })}
        </ol>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </aside>
      <section className="flex min-w-0 max-w-3xl flex-1 flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            Step {current + 1} of {steps.length}
            <span className="lg:hidden"> · {steps[current]}</span>
          </p>
          <div aria-hidden className="h-1.5 rounded-full bg-muted lg:hidden">
            <div
              className="h-1.5 rounded-full bg-flame"
              style={{ width: `${((current + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>
        {children}
        <div className="flex flex-wrap justify-between gap-3 border-t border-border pt-5">
          {footer}
        </div>
      </section>
    </div>
  )
}
