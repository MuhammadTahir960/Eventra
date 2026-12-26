import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useRejectEvent } from '@/features/admin/api'
import type { EventItem } from '@/features/events/types'
import { errorMessage } from '@/lib/api-client'
import { plural } from '@/lib/format'
import { MAX_NOTE_LENGTH } from '../constants'

// What the admin's Events page does with a decision: approving waits a few
// seconds for an Undo, and either way the next listing opens
export type ReviewHandlers = {
  approve: (event: EventItem) => void
  sentBack: (event: EventItem) => void
}

// An admin's decision on a listing waiting for review. Sending it back needs a
// note; buyers (an on-sale event back in review) keep their tickets either way.
export function ReviewActions({
  event,
  handlers,
}: {
  event: EventItem
  handlers: ReviewHandlers
}) {
  const reject = useRejectEvent()
  const [reason, setReason] = useState('')
  const [reasonMissing, setReasonMissing] = useState(false)
  const [writing, setWriting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const buttons = useRef<HTMLDivElement>(null)
  // The note box can push its own Send back button below the window
  useEffect(() => {
    if (writing) buttons.current?.scrollIntoView({ block: 'nearest' })
  }, [writing])
  const held = event.tickets_held ?? 0

  function sendBack() {
    // The backend requires a reason; say so here instead of showing its raw error
    if (!reason.trim()) return setReasonMissing(true)
    reject.mutate(
      { id: event.id, reason: reason.trim() },
      { onSuccess: () => handlers.sentBack(event) },
    )
  }

  const approveButton = (
    <Button
      variant="primary"
      onClick={held > 0 ? undefined : () => handlers.approve(event)}
    >
      Approve and put on sale
    </Button>
  )

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      {held > 0 && (
        <p className="rounded-lg bg-muted px-3 py-2.5 text-sm">
          <span className="font-semibold">Edited after it went on sale.</span>{' '}
          Buyers hold {plural(held, 'ticket')}; they keep them whatever you
          decide, and sales stay paused until you do.
        </p>
      )}
      {writing && (
        <FormField
          id={`reason-${event.id}`}
          label="Note to the organizer, needed to send it back"
          error={
            reasonMissing ? 'Tell the organizer what to change.' : undefined
          }
        >
          {(control) => (
            <Textarea
              {...control}
              autoFocus
              rows={2}
              maxLength={MAX_NOTE_LENGTH}
              placeholder="What needs to change…"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setReasonMissing(false)
              }}
            />
          )}
        </FormField>
      )}
      {reject.isError && (
        <Notice tone="error">
          {errorMessage(reject.error, 'The event could not be sent back.')}
        </Notice>
      )}
      <div
        ref={buttons}
        className="flex scroll-mb-6 flex-wrap justify-end gap-2"
      >
        {writing ? (
          <>
            <Button
              variant="ghost"
              disabled={reject.isPending}
              onClick={() => {
                setWriting(false)
                setReasonMissing(false)
                reject.reset()
              }}
            >
              Keep reviewing
            </Button>
            <Button
              variant="outline"
              disabled={reject.isPending}
              onClick={sendBack}
            >
              {reject.isPending ? 'Sending back…' : 'Send back'}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={() => setWriting(true)}>
            Send back…
          </Button>
        )}
        {writing ? null : held > 0 ? (
          // Buyers are emailed the new details, so changes get a second look
          <ConfirmDialog
            trigger={approveButton}
            title="Approve the changes?"
            description={`${event.title} goes back on sale with its edited details, and its buyers are emailed them. If a ticket price went down, buyers who paid more are refunded the difference now.`}
            confirmLabel="Approve the changes"
            open={confirming}
            onOpenChange={setConfirming}
            onConfirm={() => {
              setConfirming(false)
              handlers.approve(event)
            }}
          />
        ) : (
          approveButton
        )}
      </div>
    </div>
  )
}
