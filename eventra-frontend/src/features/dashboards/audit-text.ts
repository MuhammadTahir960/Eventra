import { formatDateTime, formatMoney, plural } from '@/lib/format'
import type { AuditEntry } from './api'

// The details after the target's name, as a plain sentence. Amounts and notes
// come from the entry's `details`, frozen when the action happened.
export function auditDetails(entry: AuditEntry): string {
  const d = entry.details
  const amount = (value: unknown) =>
    formatMoney(String(value ?? '0'), String(d.currency ?? ''))
  const time = (value: unknown) =>
    formatDateTime(String(value), String(d.time_zone))
  switch (entry.action) {
    case 'approved':
      return 'is approved and on sale.'
    case 'sent_back':
      return `was sent back: “${d.note}”`
    case 'created_event':
      return d.payee ? `was created, paid to ${d.payee}.` : 'was created.'
    case 'cancelled_event':
    case 'voided_event':
      return `${entry.action === 'voided_event' ? 'was voided after it completed' : 'was cancelled'}. ${plural(Number(d.tickets_refunded), 'ticket')} refunded in full.`
    case 'postponed_event':
      return `was postponed from ${time(d.old)} to ${time(d.new)}.`
    case 'extended_event':
      return `now ends ${time(d.new)}, not ${time(d.old)}.`
    case 'partial_refund':
      return `got ${d.percent}% of every ticket back: ${amount(d.amount)} to ${plural(Number(d.buyers), 'buyer')}.`
    case 'price_drop_refund':
      return `had a lower ticket price refunded: ${amount(d.amount)} to ${plural(Number(d.buyers), 'buyer')}.`
    case 'retried_refunds':
      return `had ${plural(Number(d.failed_refunds), 'failed refund')} sent again.`
    case 'refund_paid_by_hand':
      return `had a refused refund of ${amount(d.amount)} paid back to ${entry.person_name} by hand.`
    case 'sent_payout':
      return `paid out ${amount(d.amount)} to ${d.partner || entry.person_name}${d.account ? `, account ${d.account}` : ''}.`
    case 'added_venue':
      return 'was added as a venue.'
    case 'added_layout':
      return `got a new seat map, “${d.layout}”.`
    case 'edited_layout':
      return `had its seat map “${d.layout}” changed.`
    case 'deleted_layout':
      return `lost its seat map “${d.layout}”.`
    case 'fulfilled_venue_request':
      return `was added from ${entry.person_name}’s venue request.`
    case 'turned_down_venue_request':
      return d.note
        ? `was turned down: “${d.note}”`
        : 'was turned down as a venue.'
    case 'moved_to_trash':
      return 'was moved to the trash.'
    case 'restored':
      return 'was restored from the trash.'
    case 'deleted_forever':
      return 'was deleted forever.'
    case 'changed_role':
      return `went from ${d.old_role || 'a new account'} to ${d.new_role}.`
    default:
      return ''
  }
}
