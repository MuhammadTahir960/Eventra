import { useEffect, useRef, type ReactNode } from 'react'
import { CARD_GAP_PX, DEMO_BANNER_PX } from '@/lib/constants'
import { SELECTED_ROW, WIDE } from '@/lib/use-selection'
import { cn } from '@/lib/utils'

// The panel's highest resting place: under the demo strip
const TOP = DEMO_BANNER_PX + CARD_GAP_PX

// Keeps a sticky panel taller than the window fully reachable without a
// scrollbar of its own: it scrolls with the page until its bottom is in view,
// then holds; scrolling up brings its top back. A panel that fits just sticks.
function useStickyBothWays(panelKey: string | null | undefined) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const panel = ref.current
    if (!panel) return
    const wide = window.matchMedia?.(WIDE)
    let top = TOP
    let lastY = window.scrollY
    // Read only when the panel resizes: reading it on every scroll would force
    // a layout right after the last `top` change
    let height = panel.offsetHeight
    function place() {
      if (!panel) return
      const y = window.scrollY
      const lowest = Math.min(TOP, window.innerHeight - height - CARD_GAP_PX)
      top = Math.min(TOP, Math.max(lowest, top - (y - lastY)))
      lastY = y
      panel.style.top = wide?.matches ? `${top}px` : ''
    }
    place()
    const resized = new ResizeObserver(() => {
      height = panel.offsetHeight
      place()
    })
    resized.observe(panel)
    window.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    return () => {
      resized.disconnect()
      window.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [panelKey])
  return ref
}

// A list on the left and the selected item on the right; on phones one at a
// time. A new item (`panelKey`) shows from its top.
export function Workbench({
  list,
  panel,
  panelKey,
  label,
  open,
  onBack,
  backLabel,
  listClassName,
  panelClassName = 'lg:w-[420px] lg:shrink-0',
}: {
  list: ReactNode
  panel: ReactNode
  panelKey?: string | null
  label: string
  open: boolean
  onBack: () => void
  backLabel: string
  listClassName?: string
  panelClassName?: string
}) {
  const panelRef = useStickyBothWays(panelKey)
  return (
    <div className="flex flex-col gap-7 lg:flex-row lg:items-start">
      <section
        className={cn(
          'flex min-w-0 flex-col gap-4',
          listClassName ?? 'lg:flex-1',
          open && 'max-lg:hidden',
        )}
      >
        {list}
      </section>
      {panel && (
        <aside
          key={panelKey ?? undefined}
          ref={panelRef}
          aria-label={label}
          className={cn(
            'flex min-w-0 flex-col gap-4 panel p-6 lg:sticky lg:top-[calc(1.5rem+var(--demo-banner))]',
            panelClassName,
            !open && 'max-lg:hidden',
          )}
        >
          <button
            type="button"
            onClick={onBack}
            className="link-block -my-2 self-start lg:hidden"
          >
            ‹ {backLabel}
          </button>
          {panel}
        </aside>
      )}
    </div>
  )
}

// The one key figure of a panel, in flame, with its quieter companions beside it
export function KeyFigure({
  label,
  value,
  children,
}: {
  label: string
  value: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end gap-x-7 gap-y-3 border-y border-border py-3.5">
      <div>
        <p className="text-caption text-muted-foreground">{label}</p>
        <p className="tabular font-display mt-0.5 text-4xl leading-none text-flame">
          {value}
        </p>
      </div>
      {children}
    </div>
  )
}

export function Facts({
  items,
  className,
  large = false,
}: {
  items: [string, ReactNode][]
  className?: string
  // Figures to read at a glance, in the display type
  large?: boolean
}) {
  return (
    <dl className={cn('grid grid-cols-2 gap-x-5 gap-y-3', className)}>
      {items.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-caption text-muted-foreground">{term}</dt>
          <dd
            className={cn(
              'tabular break-words',
              large ? 'font-display text-2xl' : 'font-semibold',
            )}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

// A card in a queue: the whole card is the button that opens it in the panel
export function QueueItem({
  selected,
  onSelect,
  title,
  lines,
  badge,
}: {
  selected: boolean
  onSelect: () => void
  title: ReactNode
  lines: ReactNode[]
  badge?: ReactNode
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected || undefined}
        className={cn(
          'flex w-full flex-col gap-0.5 rounded-2xl border px-4 py-3.5 text-left transition-colors',
          selected
            ? cn('border-transparent', SELECTED_ROW)
            : 'border-border bg-card shadow-(--card-shadow) hover:bg-muted',
        )}
      >
        <span className="flex items-start justify-between gap-3">
          <span className="font-semibold">{title}</span>
          {badge}
        </span>
        {lines.map((line, index) => (
          <span key={index} className="text-caption text-muted-foreground">
            {line}
          </span>
        ))}
      </button>
    </li>
  )
}
