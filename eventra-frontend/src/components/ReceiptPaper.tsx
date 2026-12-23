import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

// Torn paper edge: 40 teeth, 5px deep, as a clip-path polygon
const TEETH = 40
const TORN_EDGE = `polygon(0 0, 100% 0, ${Array.from(
  { length: TEETH + 1 },
  (_, i) => {
    const x = (i / TEETH) * 100
    return `${100 - x}% ${i % 2 === 0 ? '100%' : 'calc(100% - 5px)'}`
  },
).join(', ')})`

// A strip of receipt paper (checkout's printer and the home page's example).
// --panel, not bg-card, so it stays paper on an ink surface
export function ReceiptPaper({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      className={cn(
        'bg-(--panel) px-5 pt-6 pb-8 font-mono text-[12.5px] leading-relaxed text-ink',
        className,
      )}
      style={{ clipPath: TORN_EDGE }}
    />
  )
}

export function ReceiptRule({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'my-3 border-t border-dashed border-hairline-strong',
        className,
      )}
    />
  )
}

export function ReceiptRow({
  label,
  value,
  strong = false,
}: {
  label: string
  value: string
  strong?: boolean
}) {
  return (
    <div
      className={cn(
        'flex justify-between gap-4',
        strong && 'text-[15px] font-semibold',
      )}
    >
      <span className="min-w-0 wrap-anywhere">{label}</span>
      <span className="shrink-0">{value}</span>
    </div>
  )
}
