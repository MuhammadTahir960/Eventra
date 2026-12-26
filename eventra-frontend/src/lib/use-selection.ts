import { useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

// Tailwind's lg, in its own unit, so both switch at the same width
export const WIDE = '(min-width: 64rem)'

export const SELECTED_ROW =
  'bg-flame-tint shadow-[inset_4px_0_0_var(--flame)] hover:bg-flame-tint'

export function isWide() {
  return Boolean(window.matchMedia?.(WIDE).matches)
}

// The selected item lives in the URL: it survives a reload, can be linked to,
// and on phones Back closes the panel. Wide screens open the first item
// when the URL names none; a named item that isn't in the list opens nothing.
// The item on show stays when its row leaves the list (another page, tab or
// search): it changes only when another is selected. Pages keep `selected` in
// the URL when they change page or filters.
export function useSelection<T>(items: T[], idOf: (item: T) => string) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const asked = params.get('selected')
  const [kept, setKept] = useState<T>()
  const item =
    items.find((candidate) => idOf(candidate) === asked) ??
    (kept !== undefined && idOf(kept) === asked ? kept : undefined)
  const chosen = item ?? (!asked && isWide() ? items[0] : undefined)
  // Remember it for when its row leaves the list (React's "store info from
  // previous renders" pattern; the guard stops after one extra render)
  if (chosen !== undefined && chosen !== kept) setKept(chosen)
  const selected = chosen === undefined ? null : idOf(chosen)

  // `replace` moves on without a history entry, so Back doesn't revisit it
  function select(id: string | null, { replace = isWide() } = {}) {
    const next = new URLSearchParams(params)
    if (id) next.set('selected', id)
    else next.delete('selected')
    // Wide screens keep the list where it was; on phones the panel replaces
    // the list, so it opens at the top
    setParams(next, {
      replace,
      preventScrollReset: isWide(),
      // Marks a panel opened over the list on a phone, for `close`
      // (kept when moving on in place, e.g. to the next listing to review)
      state: id ? (replace ? location.state : { fromList: true }) : undefined,
    })
  }

  // On a phone, a panel opened from the list is one step forward in history:
  // stepping back returns to the list where it was scrolled, and leaves no
  // entry for the Back gesture to reopen the panel from
  function close() {
    const state = location.state as { fromList?: boolean } | null
    if (state?.fromList) navigate(-1)
    else select(null)
  }

  return { selected, chosen, open: item !== undefined, select, close }
}
