import { signIn } from '@/test/render-page'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { RequireRole } from './RequireRole'
import { authStore } from './auth-store'

// Renders an admin-only route plus a stand-in login page
function renderAdminRoute() {
  render(
    <MemoryRouter initialEntries={['/admin/events']}>
      <Routes>
        <Route path="/login" element={<p>Login page</p>} />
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

  it('sends signed-out visitors to the login page', () => {
    renderAdminRoute()
    expect(screen.getByText('Login page')).toBeInTheDocument()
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
