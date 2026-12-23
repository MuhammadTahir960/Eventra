import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { cn } from '@/lib/utils'
import { SwapLabel } from './SwapLabel'

const HOLD_MS = 1600
const ROLLBACK_MS = 180

// For the most destructive actions: press and hold (pointer, Enter or Space)
// until the fill reaches the end. Releasing early rolls the fill back, so a
// stray click can never fire it.
export function HoldToConfirmButton({
  label,
  pendingLabel,
  pending,
  onConfirm,
  hintId,
}: {
  label: string
  // Shown while the action runs
  pendingLabel: string
  pending: boolean
  onConfirm: () => void
  // id of visible text that explains the hold, for aria-describedby
  hintId: string
}) {
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  function start() {
    if (pending || holding) return
    setHolding(true)
    timer.current = setTimeout(() => {
      setHolding(false)
      onConfirm()
    }, HOLD_MS)
  }

  function cancel() {
    if (!holding) return
    clearTimeout(timer.current)
    setHolding(false)
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    // Keep receiving pointer events even if the finger drifts off the button
    event.currentTarget.setPointerCapture?.(event.pointerId)
    start()
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
      event.preventDefault()
      start()
    }
  }

  function onKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Enter' || event.key === ' ') cancel()
  }

  const text = pending ? pendingLabel : label

  return (
    <button
      type="button"
      aria-disabled={pending || undefined}
      aria-busy={holding || undefined}
      aria-describedby={hintId}
      onPointerDown={onPointerDown}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={cancel}
      // No context menu or text selection from a long press on touch screens
      onContextMenu={(event) => event.preventDefault()}
      className="relative inline-flex h-10 touch-none items-center justify-center overflow-hidden rounded-md border border-danger-line bg-card px-4 text-sm font-medium text-danger transition-[scale] duration-160 ease-out select-none active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:active:scale-100"
    >
      <SwapLabel>{text}</SwapLabel>
      {/* The fill: same label in white on solid danger, revealed left to right */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-0 flex items-center justify-center bg-danger text-white',
          holding ? 'ease-linear' : 'ease-out',
        )}
        style={{
          clipPath: holding || pending ? 'inset(0 0 0 0)' : 'inset(0 100% 0 0)',
          transitionProperty: 'clip-path',
          transitionDuration: `${holding ? HOLD_MS : pending ? 0 : ROLLBACK_MS}ms`,
        }}
      >
        <SwapLabel>{text}</SwapLabel>
      </span>
    </button>
  )
}
