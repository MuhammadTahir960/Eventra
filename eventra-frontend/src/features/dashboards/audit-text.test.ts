import { describe, expect, it } from 'vitest'
import type { AuditEntry } from './api'
import { auditDetails } from './audit-text'

function entry(
  action: string,
  details: AuditEntry['details'] = {},
): AuditEntry {
  return {
    id: 'a',
    created_at: '2026-11-29T14:02:00Z',
    actor_name: 'Ayesha Khan',
    action,
    action_label: action,
    target_type: 'event',
    target_id: 'e',
    target_name: 'Harbour Night',
    person_name: 'Sana Malik',
    details,
  }
}

describe('auditDetails', () => {
  it('says what a lower price refunded', () => {
    expect(
      auditDetails(
        entry('price_drop_refund', {
          amount: '600.00',
          currency: 'pkr',
          buyers: 2,
        }),
      ),
    ).toBe('had a lower ticket price refunded: PKR\u00a0600.00 to 2 buyers.')
    expect(
      auditDetails(
        entry('price_drop_refund', {
          amount: '200.00',
          currency: 'pkr',
          buyers: 1,
        }),
      ),
    ).toBe('had a lower ticket price refunded: PKR\u00a0200.00 to 1 buyer.')
  })

  it('says what happened in the trash', () => {
    expect(auditDetails(entry('moved_to_trash'))).toBe(
      'was moved to the trash.',
    )
    expect(auditDetails(entry('deleted_forever'))).toBe('was deleted forever.')
  })

  it('says what happened, with the frozen amounts', () => {
    expect(
      auditDetails(
        entry('sent_payout', {
          amount: '2394.00',
          currency: 'gbp',
          partner: '',
          account: '•••• 4417',
        }),
      ),
    ).toBe('paid out £2,394.00 to Sana Malik, account •••• 4417.')
    expect(auditDetails(entry('voided_event', { tickets_refunded: 64 }))).toBe(
      'was voided after it completed. 64 tickets refunded in full.',
    )
    expect(
      auditDetails(entry('changed_role', { old_role: '', new_role: 'admin' })),
    ).toBe('went from a new account to admin.')
  })

  it('pays a Partner by name rather than the person', () => {
    expect(
      auditDetails(
        entry('sent_payout', {
          amount: '900.00',
          currency: 'pkr',
          partner: 'Pakistan Cricket Board',
          account: '',
        }),
      ),
    ).toMatch(/^paid out PKR\s900\.00 to Pakistan Cricket Board\.$/)
  })
})
