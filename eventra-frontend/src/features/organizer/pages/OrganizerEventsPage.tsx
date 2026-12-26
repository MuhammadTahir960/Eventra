import { PageHeader } from '@/components/PageHeader'
import { usePageTitle } from '@/lib/use-page-title'
import { EventsWorkbench } from '../components/EventsWorkbench'

export function OrganizerEventsPage() {
  usePageTitle('My events')
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="My events"
        description="Every event you've listed. Edits to the title, photo, dates, venue or category go back to an admin for approval."
      />
      <EventsWorkbench scope="organizer" />
    </div>
  )
}
