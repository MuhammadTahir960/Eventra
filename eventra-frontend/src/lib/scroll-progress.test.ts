import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollProgress } from './scroll-progress'

// A 1000px window on a 5000px page, with the element's top where a test puts it
let top = 0
let frames: FrameRequestCallback[] = []

function setUp(calm: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: calm }))
  vi.stubGlobal('innerHeight', 1000)
  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) =>
    frames.push(run),
  )
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(
    5000,
  )
  const element = document.createElement('div')
  element.getBoundingClientRect = () => ({ top }) as DOMRect
  return element
}

function scrollAndSettle(y: number, nextTop = top) {
  vi.stubGlobal('scrollY', y)
  top = nextTop
  window.dispatchEvent(new Event('scroll'))
  for (let i = 0; frames.length > 0 && i < 500; i += 1) frames.shift()!(0)
  expect(frames).toHaveLength(0)
}

const progress = (element: HTMLElement) =>
  Number(element.style.getPropertyValue('--p'))

describe('scrollProgress', () => {
  let stop: (() => void) | undefined

  beforeEach(() => {
    top = 1000
    frames = []
  })
  afterEach(() => {
    stop?.()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('follows the element up the window, and back down', () => {
    const element = setUp(false)
    stop = scrollProgress({ from: 1, to: 0.5 })(element)
    expect(progress(element)).toBe(0)
    scrollAndSettle(100, 750)
    expect(progress(element)).toBe(0.5)
    scrollAndSettle(50, 900)
    expect(progress(element)).toBeCloseTo(0.2)
  })

  it('stays finished once it has been, when asked to', () => {
    const element = setUp(false)
    stop = scrollProgress({ from: 1, to: 0.5, once: true })(element)
    scrollAndSettle(600, 400)
    expect(progress(element)).toBe(1)
    scrollAndSettle(0, 1000)
    expect(progress(element)).toBe(1)
  })

  it('finishes at the bottom of the page, where nothing can scroll further', () => {
    const element = setUp(false)
    stop = scrollProgress({ from: 1, to: 0.1 })(element)
    scrollAndSettle(4000, 900)
    expect(progress(element)).toBe(1)
  })

  it('leaves the finished look alone under reduced motion', () => {
    const element = setUp(true)
    stop = scrollProgress({ from: 1, to: 0.5 })(element)
    scrollAndSettle(100, 750)
    expect(element.style.getPropertyValue('--p')).toBe('')
  })
})
