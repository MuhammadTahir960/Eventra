import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api-client'
import { useRetryRefunds } from '../api'

// Sends an event's failed refunds again (202, runs in Celery). Shared by the
// admin dashboard and the event card.
export function RetryRefundsButton({
  eventId,
  className,
}: {
  eventId: string
  className?: string
}) {
  const retry = useRetryRefunds()
  return (
    <Button
      variant="outline"
      className={className}
      disabled={retry.isPending || retry.isSuccess}
      onClick={() =>
        retry.mutate(eventId, {
          onSuccess: () => toast.success('Refunds are being sent again.'),
          onError: (error) =>
            toast.error(errorMessage(error, 'Refunds could not be retried.')),
        })
      }
    >
      {retry.isSuccess ? 'Refunds sent again' : 'Retry refunds'}
    </Button>
  )
}
