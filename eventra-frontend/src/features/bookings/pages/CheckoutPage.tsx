import { BackLink } from '@/components/BackLink'
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js'
// /pure: Stripe's script loads only when a paid checkout calls loadStripe,
// not on every page that imports this module
import type { Appearance, Stripe } from '@stripe/stripe-js'
import { loadStripe } from '@stripe/stripe-js/pure'
import { useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  AlertCircleIcon,
  Clock01Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons'
import { EmptyState } from '@/components/EmptyState'
import { SeatMessage } from '@/components/SeatMessage'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { Logo } from '@/components/Logo'
import { Notice } from '@/components/Notice'
import { SwapLabel } from '@/components/SwapLabel'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { isNotFound } from '@/lib/api-client'
import { EventMedia } from '@/features/events/components/EventMedia'
import { useEvent } from '@/features/events/hooks'
import type { EventSeat } from '@/features/seating/types'
import { HelpLine } from '@/components/HelpLine'
import { formatDateTime, formatMoney, plural } from '@/lib/format'
import { sumPrices } from '@/lib/money'
import { isCalm } from '@/lib/scroll-progress'
import { cn } from '@/lib/utils'
import { isUuid } from '@/lib/ids'
import { OrderComplete } from '../components/OrderComplete'
import { hasExpired, loadCheckoutContext, type CheckoutContext } from '../api'
import {
  CONFIRM_GIVE_UP_MS,
  useBooking,
  useCheckout,
  useHasPassed,
} from '../hooks'
import { HeldUntil } from '../components/HeldUntil'
import { usePageTitle } from '@/lib/use-page-title'
import { LoadingBlock } from '@/components/LoadingBlock'
import { TotalRow } from '@/components/TotalRow'
import { seatLabel } from '@/features/seating/seat-state'

// Stripe's form drawn in the brand's tokens (it renders in its own iframe,
// so CSS variables don't reach it and the values are repeated here)
const APPEARANCE: Appearance = {
  theme: 'stripe',
  variables: {
    colorPrimary: '#111111',
    colorBackground: '#fbf8f2',
    colorText: '#111111',
    colorTextSecondary: '#434240',
    colorDanger: '#8e2439',
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
    fontSizeBase: '15px',
    borderRadius: '8px',
    spacingUnit: '4px',
  },
  rules: {
    '.Input': { borderColor: 'rgba(17, 17, 17, 0.5)', boxShadow: 'none' },
    '.Input:focus': {
      borderColor: '#111111',
      // Stripe's appearance API rejects the `rgb(r g b / a)` form
      boxShadow: '0 0 0 3px rgba(17, 17, 17, 0.15)',
    },
    '.Label': { fontWeight: '500', color: '#111111' },
  },
}
const FONTS = [
  {
    cssSrc:
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap',
  },
]

// One Stripe.js instance per publishable key
const stripeByKey = new Map<string, Promise<Stripe | null>>()
function stripeFor(key: string) {
  if (!stripeByKey.has(key))
    stripeByKey.set(
      key,
      // Stripe's floating test-mode badge would cover the total
      loadStripe(key, { developerTools: { assistant: { enabled: false } } }),
    )
  return stripeByKey.get(key)!
}

// The sand half, lined up with the site's 1200px column on wide screens
const FORM_SIDE =
  'min-w-0 bg-background px-4 sm:px-8 lg:col-start-1 lg:pr-14 lg:pl-[max(2rem,calc(50vw-600px))] xl:pr-22'

// Which way each part leaves once paid: sideways, or up and down on phones
const DOOR = {
  start: 'door [--door:0_-100dvh] lg:[--door:-101%_0]',
  order: 'door [--door:0_-100dvh] lg:[--door:101%_0]',
  form: 'door [--door:0_100dvh] lg:[--door:-101%_0]',
}

// Payments run in Stripe test mode, which declines real cards
function TestCardHint() {
  return (
    <p className="text-sm text-muted-foreground">
      Payments are in test mode. Use card{' '}
      <span className="tabular font-medium whitespace-nowrap text-foreground">
        4242 4242 4242 4242
      </span>{' '}
      with any future date and any CVC.
    </p>
  )
}

// Runs once, when the message appears: on a phone the Pay button is well below it
const showMessage = (node: HTMLElement | null) =>
  node?.scrollIntoView?.({ block: 'nearest' })

type PaymentFailure = { reason: string; charged: 'no' | 'unknown' }

function PaymentForm({
  bookingId,
  amount,
  currency,
  expired,
  progress,
  cameBackFailed,
  onPaid,
}: {
  bookingId: string
  amount: string
  currency: string | null
  expired: boolean
  progress: 'open' | 'paid' | 'confirmed'
  // Back from the bank's 3-D Secure page without approval
  cameBackFailed: boolean
  onPaid: () => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [failure, setFailure] = useState<PaymentFailure | null>(
    cameBackFailed
      ? { reason: 'Your bank did not approve the payment.', charged: 'no' }
      : null,
  )
  const [paying, setPaying] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!stripe || !elements) return
    setPaying(true)
    setFailure(null)
    const result = await stripe.confirmPayment({
      elements,
      // Only used when a card needs a redirect (3-D Secure)
      confirmParams: {
        return_url: `${window.location.origin}/checkout/${bookingId}`,
      },
      redirect: 'if_required',
    })
    if (result.error) {
      const { type, message, payment_intent: intent } = result.error
      // The answer to an earlier try got lost on the way, but it went through
      if (intent?.status === 'succeeded') return onPaid()
      setPaying(false)
      // Stripe marks unfinished fields itself
      if (type === 'validation_error') return
      setFailure({
        reason: message ?? 'The payment could not be completed.',
        charged:
          intent?.status === 'requires_payment_method' ? 'no' : 'unknown',
      })
      return
    }
    onPaid()
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      {failure && (
        <div ref={showMessage} className="scroll-m-4">
          <Notice tone="error" className="flex gap-3 rounded-xl px-4 py-4">
            <HugeiconsIcon
              icon={AlertCircleIcon}
              size={22}
              aria-hidden
              className="shrink-0"
            />
            <div className="min-w-0 wrap-anywhere">
              <p className="text-[17px] font-semibold">{failure.reason}</p>
              <p className="mt-0.5 text-body text-foreground">
                {failure.charged === 'no'
                  ? 'You haven’t been charged, and your seats are still held. Check the details or try another card.'
                  : 'Your seats are still held. Please try again.'}
              </p>
            </div>
          </Notice>
        </div>
      )}
      {/* Link would add bank and Klarna tabs on top of the card-only intent */}
      <PaymentElement
        options={{ layout: 'tabs', wallets: { link: 'never' } }}
      />
      <Button
        type="submit"
        size="lg"
        className={cn('w-full', progress !== 'open' && 'disabled:opacity-100')}
        disabled={!stripe || paying || expired}
      >
        <SwapLabel swapKey={`${progress} ${paying}`}>
          {progress === 'confirmed' ? (
            <>
              <HugeiconsIcon
                icon={Tick02Icon}
                aria-hidden
                strokeWidth={2.5}
                className="size-7"
              />
              <span className="sr-only">Paid</span>
            </>
          ) : paying ? (
            'Processing payment…'
          ) : (
            `${failure ? 'Try again and pay' : 'Pay'} ${formatMoney(amount, currency)}`
          )}
        </SwapLabel>
      </Button>
    </form>
  )
}

// On phones the card form sits below the order, so a longer list starts folded
const FOLD_ABOVE = 3

function OrderSummary({
  context,
  total,
  currency,
  className,
}: {
  context: CheckoutContext | null
  total: string
  currency: string | null
  className?: string
}) {
  // The hand-over from the seat page has no date, venue or picture
  const event = useEvent(context?.eventId).data
  const [unfolded, setUnfolded] = useState(false)
  // Standing places have no number, so one area is one line
  const lines = new Map<string, EventSeat[]>()
  for (const seat of context?.seats ?? []) {
    const label = seatLabel(seat)
    lines.set(label, [...(lines.get(label) ?? []), seat])
  }
  const folds = lines.size > FOLD_ABOVE
  // A price changed after the seats were picked: only the total is right
  const priced = sumPrices((context?.seats ?? []).map((s) => s.price)) === total

  return (
    <section
      aria-label="Order summary"
      className={cn(
        'ink-panel flex min-w-0 flex-col bg-ink text-sand lg:sticky lg:top-(--demo-banner) lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-(--app-height) lg:min-h-160 lg:self-start',
        className,
      )}
    >
      {context && (
        <div className="h-32 shrink-0 border-b border-border bg-ink-raised lg:h-[28%]">
          {event && (
            <EventMedia
              event={event}
              eager
              className="size-full rounded-none"
            />
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-5 pb-6 lg:pt-7 lg:pr-[max(2rem,calc(50vw-600px))] lg:pb-9 lg:pl-14">
        <h2 className="line-clamp-2 shrink-0 font-display text-[28px] leading-tight lg:text-[38px] lg:leading-tight">
          {context?.eventTitle ?? 'Order summary'}
        </h2>
        {event ? (
          <p className="mt-2 text-body text-muted-foreground">
            <time dateTime={event.start_datetime} className="tabular">
              {formatDateTime(event.start_datetime, event.time_zone)}
            </time>
            {event.venue && <span className="block">{event.venue.name}</span>}
          </p>
        ) : (
          !context && (
            <p className="mt-2 text-body text-muted-foreground">
              Your reserved seats
            </p>
          )
        )}
        {folds && (
          <button
            type="button"
            aria-expanded={unfolded}
            onClick={() => setUnfolded(!unfolded)}
            className="mt-3 flex min-h-11 items-center justify-between border-t border-border text-body font-semibold lg:hidden"
          >
            {plural(context?.seats.length ?? 0, 'ticket')}
            <span className="underline underline-offset-4">
              {unfolded ? 'Hide' : 'Show'}
            </span>
          </button>
        )}
        {lines.size > 0 && (
          <ul
            className={cn(
              'mt-4 border-t border-border lg:mt-5 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain',
              folds && (unfolded ? 'max-lg:mt-0' : 'max-lg:hidden'),
            )}
          >
            {[...lines].map(([label, seats]) => (
              <li
                key={label}
                className="flex justify-between gap-4 border-b border-border py-2.5 text-body"
              >
                <span className="min-w-0">
                  {seats[0].standing ? `${label} × ${seats.length}` : label}
                  {seats[0].tier_name !== seats[0].section && (
                    <span className="block text-caption text-muted-foreground">
                      {seats[0].tier_name}
                    </span>
                  )}
                </span>
                {priced && (
                  <span className="tabular font-semibold">
                    {formatMoney(
                      sumPrices(seats.map((s) => s.price)),
                      currency,
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 mb-4 flex shrink-0 justify-between text-body text-muted-foreground">
          <span>Booking fees</span>
          <span>None</span>
        </div>
        <div className="mt-auto shrink-0">
          <TotalRow
            label={
              context
                ? `Total for ${plural(context.seats.length, 'ticket')}`
                : 'Total'
            }
            total={total}
            currency={currency}
          />
        </div>
      </div>
    </section>
  )
}

export function CheckoutPage() {
  const { bookingId } = useParams()
  const location = useLocation()
  const [params] = useSearchParams()
  // Stripe's 3-D Secure redirect comes back with redirect_status in the URL
  const [paidAt, setPaidAt] = useState<number | null>(() =>
    params.get('redirect_status') === 'succeeded' ? Date.now() : null,
  )
  const paid = paidAt !== null
  const [doorsOpen, setDoorsOpen] = useState(isCalm)

  const context = useMemo<CheckoutContext | null>(
    () =>
      (location.state as CheckoutContext | null) ??
      (bookingId ? loadCheckoutContext(bookingId) : null),
    [location.state, bookingId],
  )

  const booking = useBooking(bookingId, paidAt)
  const confirmed = booking.data?.status === 'confirmed'
  // When a booking still to pay runs out. Set once, from the seconds left in
  // the first answer, so a wrong clock here doesn't matter.
  const [deadline, setDeadline] = useState<Date | null>(null)
  const secondsLeft = booking.data?.expires_in ?? null
  const isPending = booking.data?.status === 'pending'
  if (secondsLeft !== null && !deadline)
    setDeadline(new Date(booking.dataUpdatedAt + secondsLeft * 1000))
  usePageTitle(confirmed ? 'You’re going' : 'Checkout')
  // Paid on this visit: the checkout page slides apart to show the tickets.
  // A booking opened later shows them straight away.
  const opening = confirmed && deadline !== null && !doorsOpen
  // Matches how long useBooking keeps polling for the webhook
  const confirmWindow = useMemo(
    () => (paidAt ? new Date(paidAt + CONFIRM_GIVE_UP_MS) : null),
    [paidAt],
  )
  const stillConfirming = !useHasPassed(confirmWindow)
  const expired = useHasPassed(deadline) && !paid
  const checkout = useCheckout(bookingId, isPending && !paid && !expired)
  // By the clock here, or by the server's
  const ended = expired || hasExpired(checkout.error)

  if (!isUuid(bookingId) || isNotFound(booking.error)) {
    return (
      <SeatMessage
        sign="404"
        title="No such"
        turn="booking."
        body="The link may be wrong, or the booking belongs to another account."
        actions={
          <ButtonLink size="lg" to="/bookings">
            View my tickets
          </ButtonLink>
        }
      />
    )
  }

  if (failedToLoad(booking)) {
    return (
      <div className="gutter mx-auto max-w-xl pt-16">
        <LoadError query={booking} />
      </div>
    )
  }

  if (booking.isPending) {
    return (
      <LoadingBlock
        data-bare
        label="Loading checkout"
        className="grid min-h-(--app-height) lg:grid-cols-[1.12fr_1fr]"
      >
        <div className="gutter pt-10">
          <div className="h-12 w-1/3 animate-pulse rounded bg-muted" />
          <div className="mt-8 h-80 animate-pulse rounded-lg bg-muted" />
        </div>
        <div className="bg-ink max-lg:hidden" />
      </LoadingBlock>
    )
  }

  const order = booking.data
  const seatsLink = context ? `/events/${context.eventId}/seats` : '/events'

  if (!isPending && !confirmed) {
    return (
      <div className="gutter mx-auto max-w-[640px] pt-16">
        <EmptyState
          title="This booking is"
          turn="closed."
          body="It was cancelled or refunded, so it can’t be paid for."
          action={
            <ButtonLink variant="primary" to="/bookings">
              View my tickets
            </ButtonLink>
          }
        />
      </div>
    )
  }

  const key = checkout.data?.publishable_key ?? ''
  // The project never takes real payments: refuse anything but a test key
  const keyIsTest = key.startsWith('pk_test_')
  const done = paid || confirmed
  // Paid, but the confirmation is taking longer than the page keeps asking
  const stalled = paid && !confirmed && !stillConfirming

  return (
    <>
      {confirmed && (
        <OrderComplete
          order={order}
          context={context}
          scene={deadline !== null && !isCalm()}
          behind={opening}
        />
      )}
      {(isPending || opening) && (
        <div
          data-bare
          inert={opening}
          onAnimationEnd={(event) => {
            if (event.animationName !== 'door') return
            window.scrollTo(0, 0)
            setDoorsOpen(true)
          }}
          className="relative grid min-h-(--app-height) overflow-x-clip lg:grid-cols-[1.12fr_1fr] lg:grid-rows-[auto_1fr]"
        >
          <div
            className={cn(
              FORM_SIDE,
              'pt-3 pb-5 lg:pt-6 lg:pb-7',
              opening && DOOR.start,
            )}
          >
            <div className="flex items-center justify-between gap-4">
              <Link to="/" aria-label="Eventra home" className="-my-1 py-3">
                <Logo height={24} />
              </Link>
              <BackLink to={seatsLink}>Change seats</BackLink>
            </div>
            <h1 className="mt-2 font-display text-[40px] leading-none lg:mt-8 lg:text-[64px] lg:leading-none">
              Checkout
            </h1>
            {done ? (
              <p className="mt-3 flex items-center gap-2 text-body">
                <HugeiconsIcon
                  icon={Tick02Icon}
                  size={18}
                  aria-hidden
                  className="shrink-0 text-flame-text"
                />
                {paid ? 'Payment received' : 'Booking confirmed'}
              </p>
            ) : (
              deadline &&
              !ended && (
                <div className="mt-3 flex items-center gap-2">
                  <HugeiconsIcon
                    icon={Clock01Icon}
                    size={18}
                    aria-hidden
                    className="shrink-0 text-flame-text"
                  />
                  <HeldUntil deadline={deadline} />
                </div>
              )
            )}
          </div>

          <OrderSummary
            context={context}
            total={order.total_amount}
            currency={order.currency}
            className={opening ? DOOR.order : undefined}
          />

          <section
            aria-label="Payment"
            className={cn(
              FORM_SIDE,
              'flex flex-col gap-4 pt-6 pb-4 lg:pt-0',
              opening && DOOR.form,
            )}
          >
            {stalled ? (
              <EmptyState
                title="Your payment"
                turn="went through."
                body="Confirming it is taking longer than usual. Your tickets will appear in My tickets as soon as it’s done."
                action={<ButtonLink to="/bookings">View my tickets</ButtonLink>}
              />
            ) : done && !keyIsTest ? null : ended ? (
              <EmptyState
                title="Your hold"
                turn="has ended."
                body="Your seats were released. Choose again to book."
                action={
                  <ButtonLink to={seatsLink}>Choose seats again</ButtonLink>
                }
              />
            ) : failedToLoad(checkout) ? (
              <LoadError
                query={checkout}
                fallback="The payment form could not be loaded."
              />
            ) : checkout.isPending ? (
              <LoadingBlock label="Loading payment form" className="h-64" />
            ) : !keyIsTest ? (
              <Notice tone="error">
                Payments are unavailable right now. Please try again later.
              </Notice>
            ) : (
              <>
                <Elements
                  stripe={stripeFor(key)}
                  options={{
                    clientSecret: checkout.data.client_secret,
                    appearance: APPEARANCE,
                    fonts: FONTS,
                  }}
                >
                  <PaymentForm
                    bookingId={order.id}
                    amount={order.total_amount}
                    currency={order.currency}
                    expired={expired}
                    progress={confirmed ? 'confirmed' : paid ? 'paid' : 'open'}
                    cameBackFailed={params.get('redirect_status') === 'failed'}
                    onPaid={() => setPaidAt(Date.now())}
                  />
                </Elements>
                {!done && <TestCardHint />}
              </>
            )}
            {/* Stays while the doors open, so the page keeps its height */}
            {paid && !stalled && (
              <Notice>
                Confirming your payment. This usually takes a few seconds, so
                please keep this page open.
              </Notice>
            )}
            {/* No site footer here, and a failed payment needs a way to reach us */}
            <HelpLine className="mt-auto" />
          </section>
        </div>
      )}
    </>
  )
}
