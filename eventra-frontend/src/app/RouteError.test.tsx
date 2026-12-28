import { render, screen } from '@testing-library/react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { reportError } from '@/lib/report-error'
import { RouteError } from './RouteError'

vi.mock('@/lib/report-error', () => ({ reportError: vi.fn() }))

// React and the router log the error on purpose
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(reportError).mockClear()
})

function renderCrash(message: string) {
  function Crash(): never {
    throw new Error(message)
  }
  const router = createMemoryRouter([
    { path: '/', element: <Crash />, errorElement: <RouteError /> },
  ])
  render(<RouterProvider router={router} />)
}

test('a crash says it is our fault and offers a reload, home and help', () => {
  renderCrash('secret detail')

  expect(
    screen.getByRole('heading', { name: 'Something went wrong.' }),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Reload the page' })).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Go to the home page' }),
  ).toHaveAttribute('href', '/')
  expect(screen.getByRole('link', { name: /help@/ })).toBeVisible()
  expect(screen.queryByText(/secret detail/)).toBeNull()
  expect(reportError).toHaveBeenCalledExactlyOnceWith(
    new Error('secret detail'),
  )
})

test('a page file missing after a deploy says Eventra was updated', () => {
  renderCrash('Failed to fetch dynamically imported module: /assets/x.js')

  expect(
    screen.getByRole('heading', { name: 'Eventra has been updated.' }),
  ).toBeVisible()
  expect(reportError).not.toHaveBeenCalled()
})
