import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Pagination } from './Pagination'

describe('Pagination', () => {
  it('counts from the last page when asked for one past the end', () => {
    // 60 rows are 2 pages; the API answers page 5 with page 2
    const onPage = vi.fn()
    render(
      <Pagination
        page={5}
        data={{ count: 60, previous: '/events/?page=1', next: null }}
        onPage={onPage}
      />,
    )

    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(onPage).toHaveBeenCalledWith(1)
  })
})
