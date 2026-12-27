import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Mark, TICK } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/auth-store'
import { eventPlaceholder } from '@/features/events/placeholder'
import { useEvent } from '@/features/events/hooks'
import { ownsEvent } from '@/features/events/status'
import { ApiError, errorMessage } from '@/lib/api-client'
import { TIME_OF_DAY } from '@/lib/constants'
import { formatDate } from '@/lib/format'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'
import { useCheckIn, useEventSales } from '../api'
import { DoorCamera } from '../components/DoorCamera'
import { seatLabel } from '@/features/seating/seat-state'

type Result = { code: string; at: string } & (
  | { admitted: true; seat: string; name: string }
  // `checked` false: the server gave no verdict, so it isn't the ticket's fault
  | { admitted: false; checked: boolean; reason: string }
)

const verdict = (result: Result) =>
  result.admitted ? 'Admitted' : result.checked ? 'Not admitted' : 'Not checked'

// No answer, too many requests or a server fault says nothing about the ticket
const wasChecked = (caught: unknown) =>
  caught instanceof ApiError &&
  caught.status >= 400 &&
  caught.status < 500 &&
  caught.status !== 429

const RECENT = 10
// An admission clears itself; a refusal stays until staff tap, to show the guest
const ADMITTED_MS = 4000

const MARKS = {
  Admitted: TICK,
  'Not admitted': 'M6 6l12 12M18 6 6 18',
  'Not checked': 'M12 5v9M12 18.5v.5',
}

// Flame when admitted, ink when not (refused or not checked). Full screen on phones, a card beside the
// scanner on wide screens.
function Outcome({ result, onNext }: { result: Result; onNext: () => void }) {
  return (
    <div
      role={result.admitted ? 'status' : 'alert'}
      className={cn(
        'fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-8 text-center lg:static lg:z-auto lg:items-start lg:rounded-3xl lg:text-left',
        result.admitted ? 'bg-flame text-ink' : 'ink-panel',
      )}
    >
      <span
        className={cn(
          'flex size-24 items-center justify-center rounded-full lg:size-14',
          result.admitted ? 'bg-ink text-flame' : 'border-4 border-current',
        )}
      >
        <Mark path={MARKS[verdict(result)]} className="size-11" />
      </span>
      <p className="font-display mt-2 text-[3.25rem] leading-[0.95] lg:text-[2.75rem]">
        {verdict(result)}
      </p>
      <p className="max-w-sm text-xl font-semibold">
        {result.admitted ? result.seat : result.reason}
      </p>
      {result.admitted && result.name && (
        <p className="text-lg">{result.name}</p>
      )}
      <p className="tabular text-sm opacity-80">{result.code}</p>
      <Button
        type="button"
        onClick={onNext}
        className={cn(
          'mt-6 h-14 w-full max-w-sm rounded-full text-base lg:hidden',
          result.admitted
            ? 'bg-ink text-sand hover:bg-ink/90'
            : 'bg-flame text-ink hover:bg-flame-hover',
        )}
      >
        Scan next
      </Button>
    </div>
  )
}

// Staff scan with the camera, type the code under the QR, or use a USB or
// Bluetooth scanner (it types the code and presses Enter). The server decides.
export function DoorPage() {
  const { id } = useParams()
  const event = useEvent(id)
  const user = useAuth().user
  usePageTitle(event.data ? `Door: ${event.data.title}` : 'Door')
  // Public events load for anyone; an organizer's door is for their own
  const othersEvent =
    user?.role === 'organizer' && event.data && !ownsEvent(event.data, user)
  const checkIn = useCheckIn(id ?? '')
  // Asked for only once the event shows it's theirs: the server refuses others'
  const sales = useEventSales(event.data && !othersEvent ? id : undefined, true)
  const [code, setCode] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [recent, setRecent] = useState<Result[]>([])
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!result?.admitted) return
    const timer = setTimeout(() => setResult(null), ADMITTED_MS)
    return () => clearTimeout(timer)
  }, [result])

  const placeholder = eventPlaceholder(id, event, {
    refused: othersEvent,
    loading: <LoadingBlock label="Loading event" className="h-64" />,
  })
  if (placeholder || !event.data) return placeholder

  function show(next: Result) {
    setResult(next)
    setRecent((list) => [next, ...list].slice(0, RECENT))
    navigator.vibrate?.(next.admitted ? 80 : [80, 60, 80])
  }

  // Whether the code was taken: one check runs at a time
  function check(raw: string) {
    const scanned = raw.trim()
    if (!scanned || checkIn.isPending) return false
    const at = new Date().toISOString()
    checkIn.mutate(scanned, {
      onSuccess: (ticket) =>
        show({
          code: scanned,
          at,
          admitted: true,
          seat: seatLabel(ticket),
          name: ticket.attendee_name,
        }),
      onError: (caught) => {
        const checked = wasChecked(caught)
        const reason = errorMessage(caught, 'The ticket could not be checked.')
        show({
          code: scanned,
          at,
          admitted: false,
          checked,
          reason: checked
            ? reason
            : `${reason} Wait a few seconds, then scan the ticket again.`,
        })
      },
      onSettled: () => {
        setCode('')
        input.current?.focus()
      },
    })
    return true
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    check(code)
  }

  const count = sales.data

  return (
    <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
      <section
        aria-label="Scan tickets"
        className="ink-panel flex min-w-0 flex-col gap-5 rounded-3xl p-5 sm:p-6"
      >
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-[1.75rem] leading-tight">Door</h1>
            <p className="text-sm text-muted-foreground">
              {event.data.title}. Each ticket gets in once.
            </p>
          </div>
          {count && (
            <span className="tabular shrink-0 rounded-full bg-muted px-3 py-1.5 text-sm font-semibold lg:hidden">
              {count.attended} / {count.tickets_kept} in
            </span>
          )}
        </header>

        <DoorCamera onCode={check} autoStart />

        <form onSubmit={submit} className="flex gap-2">
          <label htmlFor="door-code" className="sr-only">
            Ticket code
          </label>
          <Input
            id="door-code"
            ref={input}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Or type the code"
            maxLength={32}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className="h-12 min-w-0 rounded-full px-5"
          />
          <Button
            type="submit"
            variant="outline"
            className="h-12 rounded-full px-5"
            disabled={checkIn.isPending}
          >
            {checkIn.isPending ? 'Checking…' : 'Check in'}
          </Button>
        </form>
      </section>

      <div className="flex min-w-0 flex-col gap-6">
        {count && (
          <p className="hidden items-baseline gap-3 lg:flex">
            <span className="font-display tabular text-[4rem] leading-none text-flame-text">
              {count.attended}
            </span>
            <span className="text-lg font-semibold">
              of {count.tickets_kept} checked in
            </span>
          </p>
        )}

        {result && (
          <Outcome
            result={result}
            onNext={() => {
              setResult(null)
              input.current?.focus()
            }}
          />
        )}

        {recent.length > 0 && (
          <section aria-labelledby="recent-title" className="flex flex-col">
            <h2
              id="recent-title"
              className="mb-1.5 text-sm font-semibold text-muted-foreground"
            >
              Last scans on this device
            </h2>
            <ol>
              {recent.map((scan) => (
                <li
                  key={`${scan.code}-${scan.at}`}
                  className="flex items-center gap-3 border-t border-border py-2.5 text-sm"
                >
                  <span
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full',
                      scan.admitted ? 'bg-flame text-ink' : 'bg-ink text-sand',
                    )}
                  >
                    <Mark path={MARKS[verdict(scan)]} className="size-[13px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{verdict(scan)}</span>{' '}
                    <span className="text-muted-foreground">
                      {scan.admitted ? scan.name : scan.reason}
                    </span>
                  </span>
                  <span className="tabular text-muted-foreground">
                    {formatDate(scan.at, TIME_OF_DAY)}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </div>
  )
}
