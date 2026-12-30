import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { authStore, type SessionUser } from '../auth-store'
import { renderPage } from '@/test/render-page'
import { ProfilePage } from './ProfilePage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const user: SessionUser = {
  id: 'u1',
  email: 'olivia@example.com',
  username: 'olivia',
  role: 'attendee',
  first_name: 'Olivia',
  last_name: 'Bennett',
  full_name: 'Olivia Bennett',
  gender: 'female',
  avatar: 'avatar-female',
  created_at: '2026-06-15T12:00:00Z',
  is_demo: false,
}

describe('ProfilePage', () => {
  afterEach(() => {
    vi.mocked(apiFetch).mockReset()
  })

  it('shows edits on the pass at once and saves the gender', async () => {
    authStore.setUser(user)
    vi.mocked(apiFetch).mockResolvedValue({ ...user, gender: 'other' })
    renderPage(<ProfilePage />)
    const save = screen.getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Liv' },
    })
    expect(screen.getByText('Liv Bennett')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Other' }))
    fireEvent.click(save)
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/auth/me/', {
        method: 'PATCH',
        body: {
          first_name: 'Liv',
          last_name: 'Bennett',
          username: 'olivia',
          gender: 'other',
        },
      }),
    )
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument()
  })

  it('says when a username is taken, and shows the saved one', async () => {
    authStore.setUser(user)
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(
        new ApiError(400, 'Invalid', { username: ['That username is taken.'] }),
      )
      .mockResolvedValueOnce({ ...user, username: 'liv_b' })
    renderPage(<ProfilePage />)
    const field = screen.getByLabelText('Username')
    const save = screen.getByRole('button', { name: 'Save changes' })
    fireEvent.change(field, { target: { value: 'Liv_B' } })

    fireEvent.click(save)
    expect(
      await screen.findByText('That username is taken.'),
    ).toBeInTheDocument()

    fireEvent.click(save)
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument()
    expect(field).toHaveValue('liv_b')
    expect(save).toBeDisabled()
  })

  it('changes the password in place and carries on with the new tokens', async () => {
    authStore.setUser(user)
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(
        new ApiError(400, 'Invalid', {
          current_password: ["That password isn't right."],
        }),
      )
      .mockResolvedValueOnce({ access: 'new-access', refresh: 'new-refresh' })
    renderPage(<ProfilePage />)
    expect(screen.getByText('Member since 2026')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
    fireEvent.change(screen.getByLabelText('Current password'), {
      target: { value: 'old-pass' },
    })
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'orchard-lane-42' },
    })
    const submit = screen.getByRole('button', { name: 'Change password' })
    fireEvent.click(submit)
    expect(
      await screen.findByText("That password isn't right."),
    ).toBeInTheDocument()

    fireEvent.click(submit)
    expect(await screen.findByText(/^Password changed\./)).toBeInTheDocument()
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
    expect(apiFetch).toHaveBeenLastCalledWith('/auth/me/password/', {
      method: 'POST',
      body: { current_password: 'old-pass', new_password: 'orchard-lane-42' },
    })
    expect(authStore.getState().refreshToken).toBe('new-refresh')
  })

  it('shows a demo account what it can’t change', () => {
    authStore.setUser({ ...user, is_demo: true })
    renderPage(<ProfilePage />)
    expect(screen.getByText(/This is a demo account/)).toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveAttribute('readonly')
    expect(screen.queryByText('Delete account')).toBeNull()
    expect(screen.queryByText(/password$/i)).toBeNull()
  })
})
