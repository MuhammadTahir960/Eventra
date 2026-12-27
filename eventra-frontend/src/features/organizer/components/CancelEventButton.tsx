import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { type DialogControl, useConfirm } from '@/lib/use-dialog-open'
import { Button } from '@/components/ui/button'
import type { EventItem } from '@/features/events/types'
import { useCancelEvent } from '../api'
import { cancelLabel } from '@/features/events/status'

// Cancelling refunds every buyer, so it always goes through a confirmation
export function CancelEventButton({
  event,
  refunds = true,
  ...control
}: {
  // Only these fields, so the payouts page can void from a payout row
  event: Pick<EventItem, 'id' | 'title' | 'status'>
  // False when nobody holds a ticket, so there's nothing to refund
  refunds?: boolean
} & DialogControl) {
  const cancel = useCancelEvent()
  const { dialog, close, controlled } = useConfirm(
    cancel,
    'The event could not be cancelled.',
    control,
  )
  // An ended event is voided (abandoned or didn't happen), not cancelled
  const voiding = event.status === 'completed'
  const unsold = !refunds

  function confirm() {
    cancel.mutate(event.id, {
      onSuccess: () => {
        close()
        toast.success(voiding ? 'Event voided' : 'Event cancelled', {
          description: unsold
            ? undefined
            : 'Every buyer is being refunded in full.',
        })
      },
    })
  }

  return (
    <ConfirmDialog
      {...dialog}
      trigger={
        controlled ? undefined : (
          <Button variant="destructive">{cancelLabel(event, refunds)}</Button>
        )
      }
      title={voiding ? 'Void and refund everyone?' : 'Cancel this event?'}
      description={
        voiding ? (
          <>
            <strong className="font-medium text-foreground">
              {event.title}
            </strong>{' '}
            has ended. Use this only if it didn't take place or was abandoned.
            Every buyer gets a full refund and no payout is made. This can't be
            undone.
          </>
        ) : (
          <>
            <strong className="font-medium text-foreground">
              {event.title}
            </strong>{' '}
            {unsold
              ? "will be cancelled. Nobody holds a ticket, so there's nothing to refund. This can't be undone."
              : "will be taken off sale and every buyer is refunded in full. This can't be undone."}
          </>
        )
      }
      confirmLabel={voiding ? 'Void event' : 'Cancel event'}
      destructive
      onConfirm={confirm}
      // Refunding every buyer is the most destructive action in the app, so
      // it takes a deliberate hold rather than one click
      hold={voiding ? 'Voiding…' : 'Cancelling…'}
    />
  )
}
