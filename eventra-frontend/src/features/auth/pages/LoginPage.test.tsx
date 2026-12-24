import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test } from 'vitest'
import { authStore } from '../auth-store'
import { LoginPage } from './LoginPage'

const show = () =>
  render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  )

afterEach(() => authStore.clear())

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
