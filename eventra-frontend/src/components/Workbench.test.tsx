import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { QueueItem, Workbench } from './Workbench'

function setup(open: boolean) {
  const onBack = vi.fn()
  render(
    <Workbench
      label="Selected event"
      open={open}
      onBack={onBack}
      backLabel="All events"
      list={<p>The list</p>}
      panel={<p>The panel</p>}
    />,
  )
  return onBack
}

describe('Workbench', () => {
  it('hides the panel on phones until an item is open', () => {
    setup(false)
    expect(screen.getByRole('complementary')).toHaveClass('max-lg:hidden')
    expect(screen.getByText('The list').parentElement).not.toHaveClass(
      'max-lg:hidden',
    )
  })

  it('shows only the panel once open, with a way back', () => {
    const onBack = setup(true)
    expect(screen.getByText('The list').parentElement).toHaveClass(
      'max-lg:hidden',
    )
    expect(
      screen.getByRole('complementary', { name: 'Selected event' }),
    ).not.toHaveClass('max-lg:hidden')

    fireEvent.click(screen.getByRole('button', { name: /All events/ }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('leaves the panel out when there is nothing to show', () => {
    render(
      <Workbench
        label="Selected event"
        open={false}
        onBack={() => {}}
        backLabel="All events"
        list={<p>Empty</p>}
        panel={null}
      />,
    )
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })
})

describe('QueueItem', () => {
  it('is one button that marks the selected card', () => {
    const onSelect = vi.fn()
    render(
      <ul>
        <QueueItem
          selected
          onSelect={onSelect}
          title="A Midsummer Rehearsal"
          lines={['Fri, Dec 25']}
        />
      </ul>,
    )
    const card = screen.getByRole('button', { name: /A Midsummer Rehearsal/ })
    expect(card).toHaveAttribute('aria-current', 'true')
    fireEvent.click(card)
    expect(onSelect).toHaveBeenCalledOnce()
  })
})
