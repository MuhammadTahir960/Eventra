import { cn } from '@/lib/utils'

// Two or three choices in one pill, the current one in ink
export function Segmented<const T extends string>({
  label,
  options,
  current,
  onChange,
}: {
  label: string
  options: { value: T; label: string }[]
  current: T
  onChange: (value: T) => void
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex w-fit shrink-0 rounded-full border border-border bg-card p-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === current}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-11 rounded-full px-4 text-sm font-medium transition-colors lg:h-9',
            option.value === current
              ? 'bg-ink text-sand'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
