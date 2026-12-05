import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TicketChart } from './TicketChart'

// 30 days from Nov 4 to Dec 3: 5 tickets on Nov 30, 30 on Dec 2
const DAYS = Array.from({ length: 30 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10)
  return { date, tickets: i === 26 ? 5 : i === 28 ? 30 : 0 }
})

describe('TicketChart', () => {
  it('labels the scale, the busiest day and the dates', () => {
    render(<TicketChart days={DAYS} />)

    expect(
      screen.getByText('35 tickets. Busiest day: Wed, Dec 2, with 30.'),
    ).toBeInTheDocument()
    expect(screen.getByText('30 · Busiest')).toBeInTheDocument()
    // A round scale up to the busiest day, and real dates, never "Today"
    for (const tick of ['0', '10', '20', '30'])
      expect(screen.getByText(tick)).toBeInTheDocument()
    expect(screen.getByText('Nov 4')).toBeInTheDocument()
    expect(screen.getByText('Dec 3')).toBeInTheDocument()
    expect(screen.queryByText('Today')).not.toBeInTheDocument()
  })

  it('lists every day with sales in a table on request', () => {
    render(<TicketChart days={DAYS} />)

    fireEvent.click(screen.getByRole('button', { name: 'Show as a table' }))

    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows.map((row) => row.textContent)).toEqual([
      'DayTickets',
      'Mon, Nov 305',
      'Wed, Dec 230',
    ])
  })

  it('offers no table when nothing sold', () => {
    render(<TicketChart days={DAYS.map((day) => ({ ...day, tickets: 0 }))} />)
    expect(
      screen.getByText('No tickets sold in the last 30 days.'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Show as a table' }),
    ).not.toBeInTheDocument()
  })
})
