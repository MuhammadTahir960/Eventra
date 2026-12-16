import { TIME_OF_DAY } from '@/lib/constants'
import { formatDate } from '@/lib/format'
import { formatCountdown, useTimeLeft } from '../hooks'

// The only part of a page that changes every second
function Countdown({ deadline }: { deadline: Date }) {
  return <>{formatCountdown(useTimeLeft(deadline))}</>
}

// "Seats held until 7:28 PM (4:12 left)", on the seat page and at checkout
export function HeldUntil({ deadline }: { deadline: Date }) {
  return (
    <p role="timer" aria-live="off" className="text-[15px]">
      Seats held until{' '}
      <strong className="tabular font-semibold">
        {formatDate(deadline.toISOString(), TIME_OF_DAY)}
      </strong>{' '}
      <span className="tabular text-muted-foreground">
        (<Countdown deadline={deadline} /> left)
      </span>
    </p>
  )
}
