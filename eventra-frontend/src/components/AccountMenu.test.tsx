import { fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderPage, sessionUser } from '@/test/render-page'
import { AccountMenu } from './AccountMenu'

it.each([true, false])('marks only a demo account (%s)', async (is_demo) => {
  renderPage(<AccountMenu user={sessionUser({ is_demo })} />)
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  await screen.findByRole('menu')
  expect(screen.queryByText('Demo account') !== null).toBe(is_demo)
})
