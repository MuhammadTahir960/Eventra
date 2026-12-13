import { cn } from '@/lib/utils'

// A row of tabs over one panel (the event card's Details / Seat map, the edit
// page's Details / Seats)
export function Tabs<const T extends string>({
  label,
  tabs,
  current,
  onChange,
}: {
  label: string
  tabs: readonly (readonly [value: T, label: string])[]
  current: T
  onChange: (value: T) => void
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 border-b border-border"
    >
      {tabs.map(([value, text]) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={current === value}
          onClick={() => onChange(value)}
          className={cn(
            '-mb-px min-h-11 border-b-2 px-3.5 text-sm font-semibold',
            current === value
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  )
}
