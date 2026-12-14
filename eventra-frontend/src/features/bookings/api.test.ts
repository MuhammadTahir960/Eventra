import { describe, expect, it } from 'vitest'
import { loadCheckoutContext, saveCheckoutContext } from './api'

describe('checkout summaries', () => {
  it('keeps only the latest checkout', () => {
    const context = { eventId: 'e1', eventTitle: 'Gig', seats: [] }
    saveCheckoutContext('older', context)
    saveCheckoutContext('latest', context)

    expect(loadCheckoutContext('older')).toBeNull()
    expect(loadCheckoutContext('latest')).toEqual(context)
  })
})
