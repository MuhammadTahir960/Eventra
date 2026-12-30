import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ApiError, apiFetch } from '@/lib/api-client'
import { sessionUser } from '@/test/render-page'
import { authStore } from '../auth-store'
import { LoginPage } from './LoginPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const config = vi.hoisted(() => ({
  DEMO_ENABLED: true,
  checkBlocked: false,
}))
vi.mock('@/lib/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/config')>()),
  get DEMO_ENABLED() {
    return config.DEMO_ENABLED
  },
}))

// The human check passes at once
vi.mock('../components/Turnstile', () => ({
  Turnstile: ({
    onToken,
    onError,
    resetKey,
  }: {
    onToken: (token: string) => void
    onError: () => void
    resetKey: number
  }) => {
    useEffect(() => {
      if (config.checkBlocked) onError()
      else onToken(`check-${resetKey}`)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resetKey])
    return null
  },
}))

const show = () =>
  render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  )

afterEach(() => {
  authStore.clear()
  config.DEMO_ENABLED = true
  config.checkBlocked = false
  vi.mocked(apiFetch).mockReset()
})

test('says why it appeared when the session ended by itself', () => {
  authStore.clear(true)
  show()
  expect(screen.getByRole('status')).toHaveTextContent('been signed out')
})

test('says nothing after signing out on purpose', () => {
  authStore.clear()
  show()
  expect(screen.queryByRole('status')).toBeNull()
})

describe('demo tiles', () => {
  const tile = (name: RegExp) => screen.getByRole('button', { name })

  test('are gone while the demo is off', () => {
    config.DEMO_ENABLED = false
    show()
    expect(screen.queryByText(/without an account/)).toBeNull()
  })

  test('sign in with one click', async () => {
    vi.mocked(apiFetch).mockImplementation(async (path) =>
      path === '/auth/me/'
        ? sessionUser({ role: 'organizer', is_demo: true })
        : { access: 'a', refresh: 'r', role: 'organizer' },
    )
    show()
    fireEvent.click(tile(/^Organizer/))
    await waitFor(() => expect(authStore.getState().user?.is_demo).toBe(true))
    expect(apiFetch).toHaveBeenCalledWith('/auth/demo-sessions/', {
      method: 'POST',
      body: { role: 'organizer', captcha_token: 'check-1' },
      auth: false,
    })
  })

  test('say so when the security check is blocked', async () => {
    config.checkBlocked = true
    show()
    fireEvent.click(tile(/^Admin/))
    expect(await screen.findByRole('alert')).toHaveTextContent(/ad blocker/)
    expect(tile(/^Admin/)).toHaveAttribute('aria-pressed', 'false')
    expect(apiFetch).not.toHaveBeenCalled()
  })

  test('say why it failed, and a second try gets a new check', async () => {
    vi.mocked(apiFetch).mockRejectedValue(new ApiError(429, 'Too many.', null))
    show()
    fireEvent.click(tile(/^Admin/))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many.')
    fireEvent.click(tile(/^Admin/))
    await waitFor(() =>
      expect(apiFetch).toHaveBeenLastCalledWith(
        '/auth/demo-sessions/',
        expect.objectContaining({
          body: { role: 'admin', captcha_token: 'check-2' },
        }),
      ),
    )
  })
})
