import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { authStore } from '@/features/auth/auth-store'
import { page, renderPage, signIn } from '@/test/render-page'
import { UsersPage } from './UsersPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const USER = {
  id: '88888888-8888-4888-8888-888888888888',
  username: 'omar.o',
  first_name: 'Omar',
  last_name: 'Organizer',
  full_name: 'Omar Organizer',
  role: 'organizer',
  avatar: null,
  is_active: true,
  created_at: '2026-10-01T10:00:00Z',
}

function serve(url = '/admin/users') {
  vi.mocked(apiFetch).mockResolvedValue(page([USER]))
  renderPage(<UsersPage />, { url })
}

describe('UsersPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('ignores a role that is not on the list', async () => {
    serve('/admin/users?role=superuser&q=omar')
    await screen.findByRole('button', { name: /Omar Organizer/ })

    expect(apiFetch).toHaveBeenCalledWith('/admin/users/', {
      query: { search: 'omar', role: '', page: 1 },
      signal: expect.any(AbortSignal),
    })
  })

  it('opens a user with links to Django admin and their audit trail', async () => {
    serve()
    fireEvent.click(
      await screen.findByRole('button', { name: /Omar Organizer/ }),
    )

    expect(
      screen.getByRole('link', { name: 'Open in Django admin →' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining(`/django-admin/users/user/${USER.id}/change/`),
    )
    expect(
      screen.getByRole('link', { name: 'Their actions in the audit log →' }),
    ).toHaveAttribute('href', '/admin/audit-log?q=%40omar.o')
  })

  it('gives a demo admin no link to Django admin', async () => {
    signIn({ role: 'admin', is_demo: true })
    serve()
    fireEvent.click(
      await screen.findByRole('button', { name: /Omar Organizer/ }),
    )

    screen.getByRole('link', { name: 'Their actions in the audit log →' })
    expect(screen.queryByRole('link', { name: /Django admin/ })).toBeNull()
    authStore.clear()
  })
})
