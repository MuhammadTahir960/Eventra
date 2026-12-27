import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { LoginPage } from './LoginPage'
import { VerifyEmailPage } from './VerifyEmailPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

afterEach(() => vi.mocked(apiFetch).mockReset())

function open(url = '/verify-email?token=t') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('opens the sign-in page, which says the email is verified', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ detail: 'ok', email: 'x' })
  open()
  await screen.findByText('Email verified')
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
})

it('offers to sign up again when the link is expired or incomplete', async () => {
  vi.mocked(apiFetch).mockRejectedValue(new ApiError(400, 'Invalid.', {}))
  open()
  await screen.findByRole('link', { name: 'Sign up again' })
  open('/verify-email')
  expect(screen.getAllByRole('link', { name: 'Sign up again' })).toHaveLength(2)
})

it('tries again when the server could not answer', async () => {
  vi.mocked(apiFetch)
    .mockRejectedValueOnce(new ApiError(0, 'Offline.', null))
    .mockResolvedValue({ detail: 'ok', email: 'x' })
  open()
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  await screen.findByText('Email verified')
})
