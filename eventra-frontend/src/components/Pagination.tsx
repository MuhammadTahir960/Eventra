import { Button } from '@/components/ui/button'
import type { Page } from '@/lib/pagination'

// The API's page size (PAGE_SIZE in the backend settings)
const PAGE_SIZE = 50

export function Pagination({
  page,
  data,
  onPage,
}: {
  page: number
  data: Pick<Page<unknown>, 'count' | 'previous' | 'next'>
  onPage: (page: number) => void
}) {
  const totalPages = Math.max(1, Math.ceil(data.count / PAGE_SIZE))
  // Past the end (an action emptied the last page) the API sends the last
  // page, so that is the page on show
  const current = Math.min(page, totalPages)
  if (totalPages <= 1) return null

  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-4 border-t border-border pt-6"
    >
      <Button
        variant="outline"
        disabled={!data.previous}
        onClick={() => onPage(current - 1)}
      >
        Previous
      </Button>
      <span className="tabular text-sm text-muted-foreground">
        Page {current} of {totalPages}
      </span>
      <Button
        variant="outline"
        disabled={!data.next}
        onClick={() => onPage(current + 1)}
      >
        Next
      </Button>
    </nav>
  )
}
