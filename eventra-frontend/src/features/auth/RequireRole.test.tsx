import { signIn } from '@/test/render-page'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { RequireRole } from './RequireRole'
import { authStore } from './auth-store'

const LoginStandIn = () => <p>Login page, back to {useLocation().state.from}</p>

// Renders an admin-only route plus a stand-in login page
function renderAdminRoute() {
  render(
    <MemoryRouter initialEntries={['/admin/events?view=all']}>
      <Routes>
        <Route path="/login" element={<LoginStandIn />} />
        <Route element={<RequireRole roles={['admin']} />}>
          <Route path="/admin/events" element={<p>All events</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('RequireRole', () => {
  afterEach(() => {
    authStore.clear()
  })

  it('sends signed-out visitors to the login page, and back to the full address', () => {
    renderAdminRoute()
    expect(
      screen.getByText('Login page, back to /admin/events?view=all'),
    ).toBeInTheDocument()
  })

  it('offers another try, not the login page, when the server is unreachable', () => {
    authStore.setTokens('access', 'refresh')
    authStore.setStatus('unreachable')
    renderAdminRoute()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
    authStore.setStatus('ready')
  })

  it('never shows admin screens to an attendee', () => {
    signIn({ role: 'attendee' })
    renderAdminRoute()
    expect(screen.getByRole('alert')).toHaveTextContent('Not your section.')
    expect(screen.queryByText('All events')).not.toBeInTheDocument()
  })

  it('never shows admin screens to an organizer', () => {
    signIn({ role: 'organizer' })
    renderAdminRoute()
    expect(screen.queryByText('All events')).not.toBeInTheDocument()
  })

  it('lets an admin through', () => {
    signIn({ role: 'admin' })
    renderAdminRoute()
    expect(screen.getByText('All events')).toBeInTheDocument()
  })
})
