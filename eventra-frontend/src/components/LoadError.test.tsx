import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
  useQuery,
} from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ApiError } from '@/lib/api-client'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from './LoadError'

const load = vi.fn<() => Promise<string>>()

function Part() {
  const query = useQuery({ queryKey: ['part'], queryFn: load, retry: false })
  if (failedToLoad(query)) return <LoadError query={query} />
  if (query.isPending) return <p>Loading</p>
  return (
    <p>
      {query.data} <button onClick={() => void query.refetch()}>Refresh</button>
    </p>
  )
}

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Part />
    </QueryClientProvider>,
  )

afterEach(() => {
  load.mockReset()
  onlineManager.setOnline(true)
})

test('a failed load says why, and Try again loads it', async () => {
  load.mockRejectedValueOnce(
    new ApiError(500, 'Our side broke. Please try again.'),
  )
  load.mockResolvedValue('Prices')
  show()

  expect(await screen.findByRole('alert')).toHaveTextContent(
    /^Our side broke. Try again$/,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Prices')).toBeVisible()
})

test('offline, it says so and loads by itself on reconnecting', async () => {
  onlineManager.setOnline(false)
  load.mockResolvedValue('Prices')
  show()

  expect(await screen.findByRole('status')).toHaveTextContent('You’re offline')
  act(() => onlineManager.setOnline(true))
  expect(await screen.findByText('Prices')).toBeVisible()
})

test('a failed refresh keeps what is already on the page', async () => {
  load.mockResolvedValueOnce('Prices')
  load.mockRejectedValue(new ApiError(0, 'No answer.'))
  show()

  fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }))
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  expect(screen.getByText('Prices')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})
