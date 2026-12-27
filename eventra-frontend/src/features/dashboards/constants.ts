import type { CompletedFilters, PayoutState } from './api'

// The audit log's actions, grouped as on the filter. Mirrors AuditEntry.Action
// in the backend, which rejects anything else (400).
export const AUDIT_ACTION_GROUPS: {
  label: string
  actions: [string, string][]
}[] = [
  {
    label: 'Listings',
    actions: [
      ['approved', 'Approved'],
      ['sent_back', 'Sent back'],
      ['created_event', 'Created event'],
      ['postponed_event', 'Postponed event'],
      ['extended_event', 'Extended event'],
    ],
  },
  {
    label: 'Money',
    actions: [
      ['cancelled_event', 'Cancelled event'],
      ['voided_event', 'Voided event'],
      ['partial_refund', 'Partial refund'],
      ['price_drop_refund', 'Price drop refund'],
      ['retried_refunds', 'Retried refunds'],
      ['refund_paid_by_hand', 'Refund paid back by hand'],
      ['sent_payout', 'Sent payout'],
    ],
  },
  {
    label: 'Venues and people',
    actions: [
      ['added_venue', 'Added venue'],
      ['added_layout', 'Added seat map'],
      ['edited_layout', 'Edited seat map'],
      ['deleted_layout', 'Deleted seat map'],
      ['fulfilled_venue_request', 'Fulfilled venue request'],
      ['turned_down_venue_request', 'Turned down venue request'],
      ['changed_role', 'Changed role'],
    ],
  },
  {
    label: 'Trash',
    actions: [
      ['moved_to_trash', 'Moved to the trash'],
      ['restored', 'Restored'],
      ['deleted_forever', 'Deleted forever'],
    ],
  },
]

export const AUDIT_ACTIONS = new Set(
  AUDIT_ACTION_GROUPS.flatMap((group) => group.actions.map(([value]) => value)),
)

export const PAYOUT_LABEL: Record<PayoutState, string> = {
  settled: 'Paid out',
  pending: 'Being sent',
  processing: 'Being sent',
  failed: 'Send failed',
  ready: 'Ready to send',
  waiting: 'Opens a day after the event',
  eventra: 'No payout',
  free: 'No sales',
  nothing: 'Nothing to pay out',
}

// The completed list as it first shows (10 rows); the dashboards ask for it
// alongside their own data rather than after it
export const FIRST_COMPLETED: CompletedFilters = {
  country: '',
  city: '',
  limit: 10,
}

// Who an admin-listed event pays when it has no Partner
export const NO_PAYEE = 'Eventra, no Partner'
