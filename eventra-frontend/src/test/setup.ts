import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest globals are off, so unmount rendered trees between tests ourselves
afterEach(() => {
  cleanup()
})

// Pages render as on a phone, list first: jsdom's fixed 1024px counts as wide
window.matchMedia = () => ({ matches: false }) as MediaQueryList

// jsdom has no layout, so nothing ever resizes or scrolls
Element.prototype.scrollIntoView ??= () => {}
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
