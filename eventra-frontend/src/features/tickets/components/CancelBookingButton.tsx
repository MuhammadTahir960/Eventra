import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api-client'
import { useCancelBooking } from '../api'
import { isFree, type Order } from '../orders'

export function CancelBookingButton({ order }: { order: Order }) {
  const [open, setOpen] = useState(false)
  const request = useCancelBooking()
  const free = isFree(order)
  const which =
    order.tickets.length === 1
      ? 'Your ticket'
      : `All ${order.tickets.length} tickets`

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) request.reset()
      }}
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
      pending={request.isPending}
      onConfirm={() =>
        request.mutate(order.booking, {
          onSuccess: () => {
            setOpen(false)
            if (free) toast.success('Tickets returned')
            else
              toast.success('Refund on its way', {
                description: 'It goes back to the card you paid with.',
              })
          },
        })
      }
      error={
        request.isError &&
        errorMessage(request.error, 'The refund could not be requested.')
      }
    />
  )
}
