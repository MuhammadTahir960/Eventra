import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api-client'
import { sessionUser } from '@/test/render-page'
import { authApi } from './api'
import { authStore } from './auth-store'
import { refreshTokens, retryRestore } from './session'

vi.mock('./api', () => ({
  authApi: { refresh: vi.fn(), me: vi.fn() },
}))

describe('refreshTokens', () => {
  beforeEach(() => authStore.clear())

  it('does not restore tokens when the user signs out mid-refresh', async () => {
    let resolve!: (v: { access: string; refresh: string }) => void
    vi.mocked(authApi.refresh).mockReturnValue(
      new Promise((r) => (resolve = r)) as never,
    )
    authStore.setTokens('old-access', 'old-refresh')

    const pending = refreshTokens()
    authStore.clear()
    resolve({ access: 'new-access', refresh: 'new-refresh' })

    expect(await pending).toBeNull()
    expect(authStore.getState().refreshToken).toBeNull()
  })

  it('stores the rotated tokens when the session is unchanged', async () => {
    vi.mocked(authApi.refresh).mockResolvedValue({
      access: 'new-access',
      refresh: 'new-refresh',
    } as never)
    authStore.setTokens('old-access', 'old-refresh')

    expect(await refreshTokens()).toBe('new-access')
    expect(authStore.getState().refreshToken).toBe('new-refresh')
  })

  it('marks the session as ended only when the server refuses it', async () => {
    authStore.setTokens('old-access', 'old-refresh')
    vi.mocked(authApi.refresh).mockRejectedValue(new ApiError(0, 'Offline'))
    expect(await refreshTokens()).toBeNull()
    expect(authStore.getState()).toMatchObject({
      refreshToken: 'old-refresh',
      expired: false,
    })

    vi.mocked(authApi.refresh).mockRejectedValue(new ApiError(401, 'Expired'))
    expect(await refreshTokens()).toBeNull()
    expect(authStore.getState()).toMatchObject({
      refreshToken: null,
      expired: true,
    })
  })
})

describe('restoring a session', () => {
  beforeEach(() => {
    authStore.clear()
    authStore.setTokens('old-access', 'old-refresh')
    vi.mocked(authApi.refresh).mockResolvedValue({
      access: 'new-access',
      refresh: 'new-refresh',
    } as never)
  })

  it('keeps the session while the server is unreachable, then restores it', async () => {
    vi.mocked(authApi.refresh).mockRejectedValueOnce(new ApiError(503, 'Down'))
    await retryRestore()
    expect(authStore.getState()).toMatchObject({
      status: 'unreachable',
      refreshToken: 'old-refresh',
    })

    vi.mocked(authApi.me).mockRejectedValueOnce(new ApiError(0, 'Offline'))
    await retryRestore()
    expect(authStore.getState()).toMatchObject({
      status: 'unreachable',
      refreshToken: 'new-refresh',
    })

    vi.mocked(authApi.me).mockResolvedValueOnce(sessionUser())
    await retryRestore()
    expect(authStore.getState()).toMatchObject({
      status: 'ready',
      user: { id: 'u1' },
    })
  })

  it('signs out when the server refuses the session', async () => {
    vi.mocked(authApi.refresh).mockRejectedValueOnce(new ApiError(401, 'Old'))
    await retryRestore()
    expect(authStore.getState()).toMatchObject({
      status: 'ready',
      refreshToken: null,
      expired: true,
    })
  })
})

describe('a duplicated tab', () => {
  // The copy, as this tab hears it
  const copy = new BroadcastChannel('eventra-session')
  afterAll(() => copy.close())
  const renewed = { access: 'new-access', refresh: 'new-refresh' }

  beforeEach(() => {
    authStore.clear()
    authStore.setTokens('old-access', 'old-refresh')
  })

  it('is handed the new pair when this tab renews the shared token', async () => {
    vi.mocked(authApi.refresh).mockResolvedValue(renewed as never)
    const heard = new Promise((resolve) => {
      copy.onmessage = ({ data }) => resolve(data)
    })
    await refreshTokens()
    expect(await heard).toEqual({ used: 'old-refresh', ...renewed })
  })

  it('hands this tab the new pair, but never another session’s', async () => {
    copy.postMessage({ used: 'someone-else', access: 'x', refresh: 'x' })
    copy.postMessage({ used: 'old-refresh', ...renewed })
    await vi.waitFor(() =>
      expect(authStore.getState()).toMatchObject({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
      }),
    )
    authStore.clear()
    copy.postMessage({ used: 'new-refresh', access: 'y', refresh: 'y' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(authStore.getState().refreshToken).toBeNull()
  })
})
