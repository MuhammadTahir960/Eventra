import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useConfirm } from '@/lib/use-dialog-open'
import { Button } from '@/components/ui/button'
import { useCancelBooking } from '../api'
import { isFree, type Order } from '../orders'

export function CancelBookingButton({ order }: { order: Order }) {
  const request = useCancelBooking()
  const { dialog, close } = useConfirm(
    request,
    'The refund could not be requested.',
  )
  const free = isFree(order)
  const which =
    order.tickets.length === 1
      ? 'Your ticket'
      : `All ${order.tickets.length} tickets`

  return (
    <ConfirmDialog
      {...dialog}
      trigger={
        <Button variant="ghost" className="h-11 underline underline-offset-4">
          {free ? 'Can’t go? Return tickets' : 'Request a refund'}
        </Button>
      }
      title={free ? 'Return these tickets?' : 'Refund these tickets?'}
      description={
        free
          ? `${which} for "${order.title}" will be cancelled so someone else can have the seats. This can’t be undone.`
          : `${which} for "${order.title}" will be cancelled and everything you paid goes back on your card. This can’t be undone.`
      }
      confirmLabel={free ? 'Return my tickets' : 'Refund my tickets'}
      destructive
      onConfirm={() =>
        request.mutate(order.booking, {
          onSuccess: () => {
            close()
            if (free) toast.success('Tickets returned')
            else
              toast.success('Refund on its way', {
                description: 'It goes back to the card you paid with.',
              })
          },
        })
      }
    />
  )
}
