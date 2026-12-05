import { useState } from 'react'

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
