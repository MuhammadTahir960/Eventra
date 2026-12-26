import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { LoginPage } from './LoginPage'
import { ResetPasswordPage } from './ResetPasswordPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

afterEach(() => vi.mocked(apiFetch).mockReset())

function submit(password: string, confirm = password) {
  render(
    <MemoryRouter initialEntries={['/reset-password?token=t']}>
      <Routes>
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/login" element={<LoginPage />} />
      </Routes>
      <Toaster />
    </MemoryRouter>,
  )
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  type('New password', password)
  type('Confirm new password', confirm)
  fireEvent.click(screen.getByRole('button', { name: 'Save new password' }))
}

it('opens the sign-in page once the password is updated', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ detail: 'ok' })
  submit('lantern-harbour-42')
  await screen.findByText('Password updated')
  await screen.findByRole('button', { name: 'Sign in' })
})

it('moves to the field that needs fixing', () => {
  submit('lantern-harbour-42', 'other')
  expect(document.activeElement).toBe(
    screen.getByLabelText('Confirm new password'),
  )
})

it('moves to the password when the server finds it weak', async () => {
  vi.mocked(apiFetch).mockRejectedValue(
    new ApiError(400, 'Too common.', { new_password: ['Too common.'] }),
  )
  submit('password')
  await screen.findByText('Too common.')
  // The focus moves in an effect, just after the message shows
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText('New password')),
  )
})

it('offers a new link when this one is no good', async () => {
  vi.mocked(apiFetch).mockRejectedValue(
    new ApiError(400, 'Invalid or expired reset token.', {}),
  )
  submit('lantern-harbour-42')
  await screen.findByRole('link', { name: 'Request a reset link' })
  expect(screen.queryByText(/token/)).toBeNull()
})

it('keeps the form when the link may still be good', async () => {
  vi.mocked(apiFetch).mockRejectedValue(
    new ApiError(429, 'Too many requests.', {}),
  )
  submit('lantern-harbour-42')
  await screen.findByText('Too many requests.')
  expect(screen.getByLabelText('New password')).toBeTruthy()
})
