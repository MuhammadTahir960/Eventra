import { cn } from '@/lib/utils'

const PILL_ON = 'bg-ink text-sand'
const LOOKS = {
  // Two or three choices in one pill
  pill: {
    row: 'inline-flex w-fit shrink-0 rounded-full border border-border bg-card p-1',
    button:
      'h-11 rounded-full px-4 text-sm font-medium transition-colors lg:h-9',
    on: PILL_ON,
    off: 'text-muted-foreground hover:text-foreground',
  },
  // Loose pills that switch a page between lists, each with its count
  lists: {
    row: 'flex flex-wrap gap-1.5',
    button: 'h-10 rounded-full px-4 text-sm font-semibold',
    on: PILL_ON,
    off: 'border border-border bg-card hover:bg-muted',
  },
  // Underlined tabs over one panel
  underline: {
    row: 'flex gap-1 border-b border-border',
    button: '-mb-px min-h-11 border-b-2 px-3.5 text-sm font-semibold',
    on: 'border-foreground text-foreground',
    off: 'border-transparent text-muted-foreground hover:text-foreground',
  },
}

// A row of buttons of which one is chosen
export function Segmented<const T extends string>({
  label,
  options,
  current,
  onChange,
  look = 'pill',
}: {
  label: string
  options: readonly { value: T; label: string; count?: number }[]
  current: T
  onChange: (value: T) => void
  look?: keyof typeof LOOKS
}) {
  const { row, button, on, off } = LOOKS[look]
  return (
    <div role="group" aria-label={label} className={row}>
      {options.map(({ value, label: text, count }) => (
        <button
          key={value}
          type="button"
          aria-pressed={value === current}
          onClick={() => onChange(value)}
          className={cn(button, value === current ? on : off)}
        >
          {text}
          {count !== undefined && (
            <>
              {' '}
              <span className="tabular opacity-70">
                {count.toLocaleString()}
              </span>
            </>
          )}
        </button>
      ))}
    </div>
  )
}
