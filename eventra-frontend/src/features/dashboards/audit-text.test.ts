import { describe, expect, it } from 'vitest'
import type { AuditEntry } from './api'
import { formatDateTime } from '@/lib/format'
import { auditDetails } from './audit-text'

function entry(
  action: string,
  details: AuditEntry['details'] = {},
): AuditEntry {
  return {
    id: 'a',
    created_at: '2026-11-29T14:02:00Z',
    actor_name: 'Ayesha Khan',
    actor_username: 'ayesha',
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

  it('gives a moved event its old and new time at the venue', () => {
    const times = {
      old: '2026-12-04T19:00:00Z',
      new: '2026-12-11T19:00:00Z',
      time_zone: 'Asia/Karachi',
    }
    const [old, moved] = [times.old, times.new].map((time) =>
      formatDateTime(time, times.time_zone),
    )
    expect(auditDetails(entry('postponed_event', times))).toBe(
      `was postponed from ${old} to ${moved}.`,
    )
    expect(auditDetails(entry('extended_event', times))).toBe(
      `now ends ${moved}, not ${old}.`,
    )
  })

  it('says who a refused refund was paid back to', () => {
    expect(
      auditDetails(
        entry('refund_paid_by_hand', { amount: '20.00', currency: 'gbp' }),
      ),
    ).toBe('had a refused refund of £20.00 paid back to Sana Malik by hand.')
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
  it('counts one refund sent again as one', () => {
    const retried = (failed_refunds: number) =>
      auditDetails(entry('retried_refunds', { failed_refunds }))
    expect(retried(1)).toBe('had 1 failed refund sent again.')
    expect(retried(3)).toBe('had 3 failed refunds sent again.')
  })
})
