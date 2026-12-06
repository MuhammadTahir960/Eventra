import type { ReactNode } from 'react'
import { StatusBadge, type StatusTone } from '@/components/StatusBadge'

export interface AttentionItem {
  key: string
  chip: string
  tone: StatusTone
  title: string
  body: ReactNode
  action: ReactNode
}

// One row per thing to do; renders nothing when there's nothing to do
export function Attention({
  title,
  items,
}: {
  title: string
  items: AttentionItem[]
}) {
  if (items.length === 0) return null
  return (
    <section aria-labelledby="attention-title" className="flex flex-col gap-3">
      <h2 id="attention-title" className="font-display text-[22px]">
        {title}
      </h2>
      <ul className="panel px-5">
        {items.map((item) => (
          <li
            key={item.key}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-b-0"
          >
            <div className="flex-[0_0_9.5rem]">
              <StatusBadge tone={item.tone}>{item.chip}</StatusBadge>
            </div>
            <p className="min-w-0 flex-[1_1_16rem] text-[15px] text-muted-foreground">
              <span className="font-semibold text-foreground">
                {item.title}.
              </span>{' '}
              {item.body}
            </p>
            <div className="ml-auto shrink-0">{item.action}</div>
          </li>
        ))}
      </ul>
    </section>
  )
}
