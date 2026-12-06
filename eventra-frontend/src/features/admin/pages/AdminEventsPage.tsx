import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/PageHeader'
import type { EventItem } from '@/features/events/types'
import {
  type Approval,
  EventsWorkbench,
} from '@/features/organizer/pages/OrganizerEventsPage'
import { errorMessage } from '@/lib/api-client'
import { usePageTitle } from '@/lib/use-page-title'
import { useApproveEvent } from '../api'

// How long an approval waits for Undo before it's sent
const UNDO_MS = 5000

// The bar runs out as the Undo window closes
function ApprovedToast({
  title,
  left,
  onUndo,
}: {
  title: string
  left: number
  onUndo: () => void
}) {
  return (
    <div className="flex w-[356px] max-w-[calc(100vw-32px)] items-center gap-3 rounded-[10px] bg-(--ink) py-2 pr-2 pl-4 text-(--paper) shadow-overlay">
      <div className="min-w-0 flex-1 py-1">
        <p className="truncate text-sm font-semibold">{title} is on sale</p>
        <p className="text-[13px] text-(--ink-muted)">
          {left > 0
            ? `${left.toLocaleString()} left to review · showing the next one`
            : 'Nothing else is waiting'}
        </p>
        <div className="mt-2 h-0.5 overflow-hidden rounded-full bg-(--ink-line)">
          <div className="h-full origin-left bg-(--flame) motion-safe:animate-[undo-countdown_5s_linear_forwards]" />
        </div>
      </div>
      <button
        type="button"
        onClick={onUndo}
        className="min-h-11 shrink-0 rounded-md px-3 text-sm font-semibold text-(--flame) hover:bg-(--ink-raised) focus-visible:outline-2 focus-visible:outline-(--flame)"
      >
        Undo
      </button>
    </div>
  )
}

// Approving waits UNDO_MS for an Undo before it's sent, because the server has
// no "unapprove". Until then the listing is hidden from the review list.
// Leaving the page sends what's waiting; closing the tab asks first.
function useDelayedApproval(): Approval {
  const approve = useApproveEvent()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const waiting = useRef(new Map<string, { timer: number; send: () => void }>())

  const show = (id: string) =>
    setHidden((ids) => new Set([...ids].filter((other) => other !== id)))

  useEffect(() => {
    const queued = waiting.current
    const warn = (e: BeforeUnloadEvent) => {
      if (queued.size > 0) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      for (const { timer, send } of queued.values()) {
        window.clearTimeout(timer)
        send()
      }
    }
  }, [])

  function start(event: EventItem, left: number, onUndo: () => void) {
    const send = () => {
      waiting.current.delete(event.id)
      toast.dismiss(event.id)
      approve.mutateAsync(event.id).catch((caught: unknown) => {
        show(event.id)
        toast.error(
          errorMessage(caught, `${event.title} could not be approved.`),
        )
      })
    }
    const undo = () => {
      const queued = waiting.current.get(event.id)
      if (!queued) return
      window.clearTimeout(queued.timer)
      waiting.current.delete(event.id)
      toast.dismiss(event.id)
      show(event.id)
      onUndo()
    }
    setHidden((ids) => new Set(ids).add(event.id))
    waiting.current.set(event.id, {
      timer: window.setTimeout(send, UNDO_MS),
      send,
    })
    // Dismissed by send or undo, never by Sonner (which pauses on hover)
    toast.custom(
      () => <ApprovedToast title={event.title} left={left} onUndo={undo} />,
      { id: event.id, duration: Infinity },
    )
  }

  return { hidden, start }
}

// Every event on the platform: the listings to review, then every other event.
// The card beside them holds the details and every action, approving included.
export function AdminEventsPage() {
  usePageTitle('All events')
  const approval = useDelayedApproval()
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Events"
        description="Every event on the platform. Deleted events are in the trash."
      />
      <EventsWorkbench scope="admin" approval={approval} />
    </div>
  )
}
