import { expect, test, vi } from 'vitest'
import { ApiError } from './api-client'

const sent: string[] = []
vi.mock('./config', async (original) => ({
  ...(await original<typeof import('./config')>()),
  SENTRY_DSN: 'https://key@errors.example.com/1',
}))
vi.stubGlobal(
  'fetch',
  vi.fn((_url: string, init: { body: string }) => {
    sent.push(String(init.body))
    return Promise.resolve(new Response())
  }),
)

test('a crash is reported without the address token, a refused request is not', async () => {
  window.history.pushState({}, '', '/reset-password?token=private-token')
  const { reportError } = await import('./report-error')

  reportError(new ApiError(409, 'Those seats are taken.'))
  reportError(new Error('The seat map broke'))

  await vi.waitFor(() => expect(sent.join()).toContain('The seat map broke'))
  expect(sent.join()).toContain('/reset-password')
  expect(sent.join()).not.toContain('private-token')
  expect(sent.join()).not.toContain('Those seats are taken.')
})
