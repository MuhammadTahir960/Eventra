import { useState } from 'react'
import { errorMessage } from '@/lib/api-client'

// Open state for a dialog that has its own button, unless a parent passes
// `open` to open it from elsewhere (a menu); `controlled` hides the button
export type DialogControl = {
  open?: boolean
  onOpenChange?: (open: boolean) => void
}
export function useDialogOpen({ open, onOpenChange }: DialogControl) {
  const [own, setOwn] = useState(false)
  return {
    open: open ?? own,
    setOpen: onOpenChange ?? setOwn,
    controlled: open !== undefined,
  }
}

// What every button behind a ConfirmDialog shares: the dialog follows the
// `request` it runs, shows why it failed, and forgets that once closed.
// Callers `close` it when the request succeeds.
export function useConfirm(
  request: {
    isPending: boolean
    isError: boolean
    error: unknown
    reset: () => void
  },
  fallback: string,
  control: DialogControl = {},
) {
  const { open, setOpen, controlled } = useDialogOpen(control)
  return {
    controlled,
    close: () => setOpen(false),
    dialog: {
      open,
      onOpenChange: (next: boolean) => {
        setOpen(next)
        if (!next) request.reset()
      },
      pending: request.isPending,
      error: request.isError && errorMessage(request.error, fallback),
    },
  }
}
