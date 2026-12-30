import { ApiError, configureApiAuth } from '@/lib/api-client'
import { authApi, type LoginResponse } from './api'
import { authStore, type Role } from './auth-store'

// One refresh at a time: if several requests hit an expired token together
// they share this promise. Needed because the backend rotates the refresh
// token, so a second concurrent refresh would use an already-used token.
let refreshInFlight: Promise<string | null> | null = null

// A duplicated tab starts with a copy of this one's refresh token, which works
// only once: the tab that renews it hands the new pair to the other.
// shortcut: two copies renewing at the same moment still sign one of them out;
// gone once the token is an HttpOnly cookie, which every tab shares
const otherTabs = new BroadcastChannel('eventra-session')
otherTabs.onmessage = ({ data }) => {
  if (data.used === authStore.getState().refreshToken)
    authStore.setTokens(data.access, data.refresh)
}

async function performRefresh(): Promise<string | null> {
  const refreshToken = authStore.getState().refreshToken
  if (!refreshToken) return null

  try {
    const data = await authApi.refresh(refreshToken)
    // Signed out or signed in again while this was in flight: don't revive the old session
    if (authStore.getState().refreshToken !== refreshToken) return null
    // Rotation returns a new refresh token; keep the old one if absent
    const refresh = data.refresh ?? refreshToken
    authStore.setTokens(data.access, refresh)
    otherTabs.postMessage({ used: refreshToken, access: data.access, refresh })
    return data.access
  } catch (error) {
    // Only a rejected token ends the session. A network blip shouldn't.
    if (
      authStore.getState().refreshToken === refreshToken &&
      error instanceof ApiError &&
      [400, 401].includes(error.status)
    ) {
      authStore.clear(true)
    }
    return null
  }
}

export function refreshTokens(): Promise<string | null> {
  refreshInFlight ??= performRefresh().finally(() => {
    refreshInFlight = null
  })
  return refreshInFlight
}

// Wire the API client to this session (runs once, when this module loads)
configureApiAuth({
  getAccessToken: () => authStore.getState().accessToken,
  refreshAccessToken: refreshTokens,
})

// After a page reload: re-validate the saved refresh token and load the profile
let restorePromise: Promise<void> | null = null

export function restoreSession(): Promise<void> {
  restorePromise ??= (async () => {
    if (authStore.getState().status !== 'restoring') return
    if (await refreshTokens()) {
      try {
        authStore.setUser(await authApi.me())
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          authStore.clear(true)
      }
    }
    // A refused session is cleared by now; one still here just got no answer
    const { user, refreshToken } = authStore.getState()
    authStore.setStatus(user || !refreshToken ? 'ready' : 'unreachable')
  })()
  return restorePromise
}

export function retryRestore(): Promise<void> {
  restorePromise = null
  authStore.setStatus('restoring')
  return restoreSession()
}

export const signIn = async (email: string, password: string) =>
  startSession(await authApi.login(email, password))

export const startDemo = async (role: Role, captchaToken: string) =>
  startSession(await authApi.startDemo(role, captchaToken))

// Signing in gives tokens + role; the profile needs a second call
async function startSession({
  access,
  refresh,
  role,
}: LoginResponse): Promise<Role> {
  authStore.setTokens(access, refresh)
  try {
    const user = await authApi.me()
    authStore.setSession(user, access, refresh)
    return role
  } catch (error) {
    authStore.clear()
    throw error
  }
}

export async function signOut(): Promise<void> {
  const refreshToken = authStore.getState().refreshToken
  try {
    // Blacklists the refresh token server-side
    if (refreshToken) await authApi.logout(refreshToken)
  } catch {
    // Offline or already expired: still sign out locally
  } finally {
    authStore.clear()
  }
}
