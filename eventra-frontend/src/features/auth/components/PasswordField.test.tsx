import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PasswordField } from './PasswordField'

const met = (value: string) => {
  const { unmount } = render(
    <PasswordField
      id="p"
      label="Password"
      value={value}
      onChange={() => {}}
      autoComplete="new-password"
      rules
    />,
  )
  const count = screen.queryAllByText('Done:').length
  unmount()
  return count
}

it('ticks each rule as the password meets it', () => {
  expect(met('')).toBe(0)
  expect(met('abc')).toBe(1) // not all numbers
  expect(met('12345678')).toBe(1) // long enough
  expect(met('abc12345')).toBe(2)
})
