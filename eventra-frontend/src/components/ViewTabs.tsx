import { cn } from '@/lib/utils'

// Pill buttons that switch a page between lists, each with its count
export function ViewTabs<const T extends string>({
  label,
  tabs,
  current,
  onChange,
}: {
  label: string
  tabs: { value: T; label: string; count: number }[]
  current: T
  onChange: (value: T) => void
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          aria-pressed={tab.value === current}
          onClick={() => onChange(tab.value)}
          className={cn(
            'h-10 rounded-full px-4 text-sm font-semibold',
            tab.value === current
              ? 'bg-ink text-sand'
              : 'border border-border bg-card hover:bg-muted',
          )}
        >
          {tab.label}{' '}
          <span className="tabular opacity-70">
            {tab.count.toLocaleString()}
          </span>
        </button>
      ))}
    </nav>
  )
}
