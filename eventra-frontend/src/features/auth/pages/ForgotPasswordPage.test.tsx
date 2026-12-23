import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { ForgotPasswordPage } from './ForgotPasswordPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

afterEach(() => vi.mocked(apiFetch).mockReset())

it('says to check the email once the link is sent', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ detail: 'ok' })
  render(<ForgotPasswordPage />, { wrapper: MemoryRouter })
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'sana@example.com' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }))
  await screen.findByRole('heading', { name: 'Check your email.' })
  expect(screen.queryByText(/Enter your email/)).toBeNull()
})
