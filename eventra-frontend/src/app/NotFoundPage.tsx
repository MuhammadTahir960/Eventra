import { ButtonLink } from '@/components/ui/button-link'
import { usePageTitle } from '@/lib/use-page-title'
import { SeatMessage } from '@/components/SeatMessage'

export function NotFoundPage() {
  usePageTitle('Page not found')
  return (
    <SeatMessage
      sign="404"
      title="No such"
      turn="seat."
      body="The page you’re looking for has moved or never existed."
      actions={
        <>
          <ButtonLink size="lg" to="/events">
            Browse events
          </ButtonLink>
          <ButtonLink variant="outline" size="lg" to="/">
            Go to the home page
          </ButtonLink>
        </>
      }
    />
  )
}
