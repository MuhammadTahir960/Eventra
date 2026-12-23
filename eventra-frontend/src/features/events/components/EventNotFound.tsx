import { SeatMessage } from '@/components/SeatMessage'
import { ButtonLink } from '@/components/ui/button-link'

export function EventNotFound() {
  return (
    <SeatMessage
      sign="404"
      title="No such"
      turn="event."
      body="It may have been removed, or the link is wrong."
      actions={
        <ButtonLink size="lg" to="/events">
          Browse events
        </ButtonLink>
      }
    />
  )
}
