import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Steps } from './Steps'

const STEPS = ['Venue', 'Details', 'Ticket tiers', 'Review']

function setup(current: number, reached: number) {
  const onJump = vi.fn()
  render(
    <Steps
      title="Create an event"
      steps={STEPS}
      current={current}
      reached={reached}
      onJump={onJump}
      footer={<button type="button">Continue</button>}
    >
      <p>Step body</p>
    </Steps>,
  )
  return onJump
}

describe('Steps', () => {
  it('marks the current step and says where you are', () => {
    setup(1, 1)
    expect(screen.getByRole('button', { name: /Details/ })).toHaveAttribute(
      'aria-current',
      'step',
    )
    expect(screen.getByText(/Step 2 of 4/)).toBeInTheDocument()
  })

  it('jumps back to a reached step but not ahead of it', () => {
    const onJump = setup(2, 2)
    fireEvent.click(screen.getByRole('button', { name: /Venue/ }))
    expect(onJump).toHaveBeenCalledWith(0)

    expect(screen.getByRole('button', { name: /Review/ })).toBeDisabled()
  })
})
