import { Notice } from '@/components/Notice'
import type { EventItem } from '../types'

// Why an admin sent the event back, while it waits for its organizer
export function SentBackNotice({
  event,
}: {
  event: Pick<EventItem, 'status' | 'rejection_reason'>
}) {
  if (event.status !== 'rejected' || !event.rejection_reason) return null
  return (
    <Notice tone="error">
      <strong className="font-semibold">Sent back:</strong>{' '}
      {event.rejection_reason}
    </Notice>
  )
}
