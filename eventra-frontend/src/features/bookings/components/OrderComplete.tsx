import { toCents } from '@/lib/money'
import { HugeiconsIcon } from '@hugeicons/react'
import { Tick02Icon } from '@hugeicons/core-free-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { ButtonLink } from '@/components/ui/button-link'
import { EventMedia } from '@/features/events/components/EventMedia'
import { useEvent } from '@/features/events/hooks'
import { seatLabel } from '@/features/seating/seat-state'
import type { Booking } from '@/features/seating/types'
import { formatDateTime, formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { CheckoutContext } from '../api'

// The first ticket lies on top, so the stack is drawn back to front
const STACK = [
  'ink-panel -rotate-4 bg-ink text-sand [--at:1.75s] lg:group-hover:-translate-x-10 lg:group-hover:-rotate-12',
  'translate-x-5 -translate-y-2.5 rotate-7 bg-(--panel) [--at:1.9s] lg:translate-x-8',
  'translate-x-10 -translate-y-3 rotate-14 bg-(--sand-raised) [--at:2.05s] lg:group-hover:rotate-20 lg:translate-x-16 lg:group-hover:translate-x-24',
]

// The page after paying. `scene` plays its entrance (the flame settling into the
// arch, the tickets coming up); `behind` keeps it under the checkout page while
// that slides apart.
export function OrderComplete({
  order,
  context,
  scene,
  behind,
}: {
  order: Booking
  context: CheckoutContext | null
  scene: boolean
  behind: boolean
}) {
  const event = useEvent(context?.eventId).data
  const heading = useRef<HTMLHeadingElement>(null)
  const seats = context?.seats ?? []
  const free = toCents(order.total_amount) === 0
  const arrive = scene && 'arrive'

  // The seat page has just cached the buyer's tickets, without these ones
  const client = useQueryClient()
  useEffect(() => {
    void client.invalidateQueries({ queryKey: ['tickets'], refetchType: 'all' })
  }, [client])

  // The Pay button that had focus is gone; this also reads the news out
  useEffect(() => {
    if (!behind) heading.current?.focus({ preventScroll: true })
  }, [behind])

  return (
    <div
      data-no-footer
      data-arrival={scene || undefined}
      className={cn(
        'overflow-hidden bg-background pt-[calc(4rem+1px)]',
        // The header lies over the page's own top padding, so nothing moves when it arrives
        behind ? 'fixed inset-0' : '-mt-[calc(4rem+1px)] min-h-dvh',
      )}
    >
      <div className="gutter mx-auto grid min-h-[calc(100dvh-4rem-1px)] max-w-[1264px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,1fr)_500px] lg:grid-rows-1 lg:gap-8">
        <div className="relative z-10 pt-8 text-center lg:self-center lg:pt-0 lg:pb-16 lg:text-left">
          <h1
            ref={heading}
            tabIndex={-1}
            className="font-display text-[clamp(4rem,19vw,4.75rem)] leading-[0.92] outline-none lg:text-[clamp(5rem,8vw,7.625rem)] lg:leading-[0.92]"
          >
            <span className="-mb-[0.2em] inline-block overflow-hidden pr-[0.08em] pb-[0.2em] align-bottom">
              <span
                className={cn(
                  'inline-block [--at:1.35s] [--from:150%] [--speed:750ms]',
                  arrive,
                )}
              >
                You’re
              </span>
            </span>{' '}
            <span className="-mb-[0.2em] -ml-[0.1em] inline-block overflow-hidden pr-[0.08em] pb-[0.2em] pl-[0.1em] align-bottom font-turn">
              <span
                className={cn(
                  'inline-block [--at:1.47s] [--from:150%] [--speed:750ms]',
                  arrive,
                )}
              >
                going.
              </span>
            </span>
          </h1>
          <p
            className={cn(
              'mx-auto mt-3 max-w-[25em] [--at:1.75s] lg:mx-0 lg:mt-6 lg:text-[19px]',
              arrive,
            )}
          >
            Your tickets are ready, and a copy is on its way to your email.
          </p>
          <div
            className={cn(
              'mt-4 flex flex-col gap-3 [--at:1.87s] sm:flex-row sm:justify-center lg:mt-7 lg:justify-start',
              arrive,
            )}
          >
            <ButtonLink variant="primary" size="lg" to="/bookings">
              View my tickets
            </ButtonLink>
            <ButtonLink variant="outline" size="lg" to="/events">
              Browse events
            </ButtonLink>
          </div>
          <dl
            className={cn(
              'mt-5 flex justify-center gap-6 text-[15px] [--at:2s] lg:mt-8 lg:justify-start lg:gap-10',
              arrive,
            )}
          >
            {[
              ['Order', order.id.slice(0, 8).toUpperCase()],
              ...(seats.length ? [['Tickets', seats.length]] : []),
              [
                free ? 'Total' : 'Total paid',
                formatMoney(order.total_amount, order.currency),
              ],
            ].map(([name, value]) => (
              <div key={name}>
                <dt className="text-[13px] text-muted-foreground">{name}</dt>
                <dd className="tabular font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="relative mx-auto mt-8 min-h-88 w-full max-w-80 lg:mt-0 lg:max-w-none">
          <div
            aria-hidden
            className={cn(
              'absolute inset-x-0 bottom-0 h-full origin-bottom rounded-t-full bg-flame lg:h-[86%] lg:max-h-180',
              scene && 'arch-settle',
            )}
          />
          {seats.length > 0 ? (
            <ul className="group absolute bottom-10 left-1/2 h-64 w-50 -translate-x-[60%] lg:bottom-[12%] lg:h-90 lg:w-75 lg:-translate-x-[65%] xl:-translate-x-[57%]">
              {seats
                .slice(0, STACK.length)
                .map((seat, index) => (
                  <li
                    key={seat.id}
                    className={cn(
                      'absolute inset-x-0 bottom-0 origin-[50%_120%] overflow-hidden rounded-[18px] shadow-[0_18px_40px_rgb(17_17_17/0.28)] transition-[translate,rotate] duration-300 ease-out [--fade:1] [--from:40rem] [--speed:900ms] lg:rounded-[22px]',
                      STACK[index],
                      arrive,
                    )}
                  >
                    <div className="h-25 lg:h-42">
                      {event && (
                        <EventMedia
                          event={event}
                          eager
                          className="size-full rounded-none"
                        />
                      )}
                    </div>
                    <div className="p-3.5 lg:p-5">
                      <p className="line-clamp-2 font-display text-xl leading-tight lg:text-[27px] lg:leading-[1.05]">
                        {context?.eventTitle}
                      </p>
                      {event && (
                        <p className="mt-1 text-[13px] text-muted-foreground lg:text-sm">
                          {formatDateTime(
                            event.start_datetime,
                            event.time_zone,
                          )}
                        </p>
                      )}
                      <p className="mt-2.5 line-clamp-2 border-t-2 border-dashed border-current pt-2.5 text-[13px] font-semibold lg:mt-4 lg:pt-3.5 lg:text-[15px]">
                        {seatLabel(seat)}
                      </p>
                    </div>
                  </li>
                ))
                .reverse()}
            </ul>
          ) : (
            // Opened without the seat page's hand-over: no tickets to draw
            <HugeiconsIcon
              icon={Tick02Icon}
              aria-hidden
              className="absolute inset-x-0 top-1/3 mx-auto size-32 text-ink lg:top-2/5 lg:size-48"
            />
          )}
        </div>
      </div>
    </div>
  )
}
