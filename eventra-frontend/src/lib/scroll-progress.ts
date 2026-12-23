// Scroll-linked effects without a library: an element's progress, 0 to 1, is
// written to its --p variable and the styles do the rest. Styles fall back to
// the finished look (var(--p, 1)), so nothing depends on this running, and it
// stays off for people who ask for reduced motion.

type Range =
  // From the element's top at `from` of the window's height to its top at `to`;
  // `once` keeps it finished when scrolled back
  | { from: number; to: number; once?: boolean }
  // Over the page's first pixels of scroll
  | { scrolled: number }

interface Item {
  element: HTMLElement
  range: Range
  shown: number
  done: boolean
}

const EASE = 0.16
const items = new Set<Item>()
let frame = 0

export const isCalm = () =>
  !window.matchMedia ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

function target({ element, range }: Item): number {
  if ('scrolled' in range) return window.scrollY / range.scrolled
  const height = window.innerHeight
  // At the very bottom nothing can scroll further, so everything is finished
  const bottom = document.documentElement.scrollHeight - height - 2
  if (window.scrollY >= bottom) return 1
  return (
    (height * range.from - element.getBoundingClientRect().top) /
    (height * (range.from - range.to))
  )
}

function show(item: Item, value: number) {
  item.shown = value
  item.element.style.setProperty('--p', value.toFixed(4))
}

function wanted(item: Item): number {
  if (item.done) return 1
  const value = Math.min(1, Math.max(0, target(item)))
  return 'once' in item.range && item.range.once
    ? Math.max(value, item.shown)
    : value
}

function step() {
  frame = 0
  if (isCalm()) {
    for (const item of items) item.element.style.removeProperty('--p')
    return
  }
  // Read every position before writing any style
  const next = [...items].map((item) => [item, wanted(item)] as const)
  let moving = false
  for (const [item, value] of next) {
    if (value === item.shown) continue
    const near = Math.abs(value - item.shown) < 0.002
    show(item, near ? value : item.shown + (value - item.shown) * EASE)
    if (near && value === 1 && 'once' in item.range && item.range.once)
      item.done = true
    moving ||= !near
  }
  if (moving) schedule()
}

function schedule() {
  frame ||= requestAnimationFrame(step)
}

// A ref for the element that moves: `ref={rise}` with a module-level
// `const rise = scrollProgress({ from: 1, to: 0.55, once: true })`. Several
// elements can share one.
export function scrollProgress(range: Range) {
  return (element: HTMLElement | null) => {
    if (!element) return
    const item: Item = { element, range, shown: 0, done: false }
    if (items.size === 0) {
      window.addEventListener('scroll', schedule, { passive: true })
      window.addEventListener('resize', schedule)
    }
    items.add(item)
    // Placed before the first paint, so it never flashes in its finished look
    if (!isCalm()) show(item, wanted(item))
    return () => {
      items.delete(item)
      if (items.size > 0) return
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }
}
