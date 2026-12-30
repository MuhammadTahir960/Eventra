import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { AuditEntry } from '../api'
import { AuditList } from './AuditList'

const entry = (fields: Partial<AuditEntry>): AuditEntry => ({
  id: 'a1',
  created_at: '2026-11-29T04:12:00Z',
  actor_name: 'Ada Admin',
  actor_username: 'ada',
  action: 'approved_event',
  action_label: 'Approved',
  target_type: 'event',
  target_id: 'e1',
  target_name: 'Harbor Lights',
  person_name: '',
  details: {},
  ...fields,
})

describe('AuditList', () => {
  it('links an event to its Sales report, and leaves other targets as text', () => {
    render(
      <MemoryRouter>
        <AuditList
          entries={[
            entry({}),
            entry({
              id: 'a2',
              action: 'changed_role',
              action_label: 'Role changed',
              target_type: 'user',
              target_id: 'u1',
              target_name: 'Omar Organizer',
            }),
          ]}
        />
      </MemoryRouter>,
    )

    expect(screen.getByRole('link', { name: 'Harbor Lights' })).toHaveAttribute(
      'href',
      '/admin/events/e1/sales',
    )
    expect(
      screen.queryByRole('link', { name: 'Omar Organizer' }),
    ).not.toBeInTheDocument()
  })
})
