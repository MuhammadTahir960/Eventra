import { AlertDialog } from '@base-ui/react/alert-dialog'
import {
  useEffect,
  useId,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Button } from '@/components/ui/button'
import { HoldToConfirmButton } from './HoldToConfirmButton'
import { Notice } from './Notice'

// For actions that can't be undone (cancel an event, reject, settle).
// `trigger` is the button that opens it (none when a parent opens it, e.g.
// from a menu); `onConfirm` runs the action and the
// dialog stays open (showing `pending`) until the caller closes it.
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep it',
  destructive = false,
  pending = false,
  open,
  onOpenChange,
  onConfirm,
  children,
  error,
  hold,
}: {
  trigger?: ReactElement
  title: string
  description: ReactNode
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  pending?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  // Extra fields, such as a rejection reason
  children?: ReactNode
  // Why the action failed
  error?: string | false
  // For the most destructive actions: takes a press and hold instead of a
  // click. The text shows while the action runs, e.g. "Cancelling…"
  hold?: string
}) {
  const hintId = useId()
  // A double click lands before `pending` re-renders, so lock on the first
  // click and unlock once a render shows the action isn't running
  const locked = useRef(false)
  useEffect(() => {
    if (!pending) locked.current = false
  })
  function confirm() {
    if (locked.current || pending) return
    locked.current = true
    onConfirm()
  }

  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <AlertDialog.Trigger render={trigger} />}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-ink/30 transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup className="fixed overscroll-contain top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-card overflow-y-auto p-6 shadow-overlay transition-[opacity,scale] duration-200 ease-out data-ending-style:scale-[0.96] motion-reduce:data-starting-style:scale-100 motion-reduce:data-ending-style:scale-100 data-ending-style:opacity-0 data-starting-style:scale-[0.96] data-starting-style:opacity-0">
          <AlertDialog.Title className="font-display text-[28px] leading-tight">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-body text-muted-foreground">
            {description}
          </AlertDialog.Description>
          {children && <div className="mt-4">{children}</div>}
          {hold && (
            <p id={hintId} className="mt-3 text-caption text-muted-foreground">
              Press and hold the button until it fills to confirm.
            </p>
          )}
          {error && (
            <Notice tone="error" className="mt-3">
              {error}
            </Notice>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <AlertDialog.Close
              render={<Button variant="ghost" />}
              disabled={pending}
            >
              {cancelLabel}
            </AlertDialog.Close>
            {hold ? (
              <HoldToConfirmButton
                label={`Hold to ${confirmLabel.toLowerCase()}`}
                pendingLabel={hold}
                hintId={hintId}
                pending={pending}
                onConfirm={onConfirm}
              />
            ) : (
              <Button
                variant={destructive ? 'destructive' : 'ink'}
                disabled={pending}
                onClick={confirm}
              >
                {pending ? 'Working…' : confirmLabel}
              </Button>
            )}
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
