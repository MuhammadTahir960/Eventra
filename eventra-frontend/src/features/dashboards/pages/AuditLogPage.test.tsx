import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/lib/api-client'
import { page, renderPage } from '@/test/render-page'
import { AuditLogPage } from './AuditLogPage'

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiFetch: vi.fn(),
}))

const ENTRY = {
  id: '66666666-6666-4666-8666-666666666666',
  created_at: '2026-11-29T10:00:00Z',
  actor_name: 'Ada Admin',
  actor_username: 'ada',
  action: 'approved',
  action_label: 'Approved',
  target_type: 'event',
  target_id: '77777777-7777-4777-8777-777777777777',
  target_name: 'The Glass Orchard',
  person_name: 'Omar Organizer',
  details: {},
}

function serve(url = '/admin/audit-log') {
  vi.mocked(apiFetch).mockResolvedValue(page([ENTRY]))
  renderPage(<AuditLogPage />, { url })
}

const lastQuery = () => vi.mocked(apiFetch).mock.lastCall?.[1]?.query

describe('AuditLogPage', () => {
  afterEach(() => vi.mocked(apiFetch).mockReset())

  it('lists entries', async () => {
    serve()
    expect(await screen.findByText('The Glass Orchard')).toBeInTheDocument()
    expect(screen.getByText('@ada')).toBeInTheDocument()
  })

  it('drops an action that is not on the list and caps the search', async () => {
    serve(`/admin/audit-log?action=drop_tables&q=${'a'.repeat(150)}`)
    await screen.findByText('The Glass Orchard')

    expect(lastQuery()).toEqual({
      page: 1,
      search: 'a'.repeat(100),
      action: undefined,
    })
  })

  it('filters by action', async () => {
    serve()
    await screen.findByText('The Glass Orchard')

    fireEvent.change(screen.getByLabelText('Action'), {
      target: { value: 'approved' },
    })
    await waitFor(() =>
      expect(lastQuery()).toEqual({
        page: 1,
        search: undefined,
        action: 'approved',
      }),
    )
  })
})
