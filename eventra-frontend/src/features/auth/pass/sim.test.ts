import { describe, expect, it } from 'vitest'
import {
  BOX_HEIGHT,
  CARD,
  HANG,
  HIDDEN,
  STEPS_PER_SECOND,
  STRAP,
} from './constants'
import { createPassSim } from './sim'

describe('createPassSim', () => {
  it('falls from out of sight, is held by its strap and comes to rest facing front', () => {
    const sim = createPassSim()
    expect(sim.position.y - CARD.height / 2).toBeGreaterThan(-HIDDEN)

    let lowest = 0
    let seconds = 0
    while (!sim.still && seconds < 15) {
      sim.step(1 / STEPS_PER_SECOND)
      seconds += 1 / STEPS_PER_SECOND
      lowest = Math.min(lowest, sim.position.y)
    }
    const rest = -(STRAP.length + HANG)
    expect(seconds).toBeLessThan(10)
    expect(lowest).toBeGreaterThan(rest - 0.2)
    expect(sim.position.y).toBeCloseTo(rest, 1)
    expect(sim.position.x).toBeCloseTo(0, 1)
    expect(sim.yaw).toBeCloseTo(0, 1)
    // The page's box ends where the hanging card does
    expect(CARD.height / 2 - rest - HIDDEN).toBeCloseTo(BOX_HEIGHT)
  })
})
