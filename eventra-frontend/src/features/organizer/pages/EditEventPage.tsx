import { SentBackNotice } from '@/features/events/components/SentBackNotice'
import { useMemo, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadingBlock } from '@/components/LoadingBlock'
import { LoadError } from '@/components/LoadError'
import { Notice } from '@/components/Notice'
import { Steps } from '@/components/Steps'
import { Segmented } from '@/components/Segmented'
import { UnsavedChanges } from '@/components/UnsavedChanges'
import { TableFrame } from '@/components/TableFrame'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { useCategories, useCountries } from '@/features/catalog/hooks'
import { useEvent, useTicketTiers } from '@/features/events/hooks'
import { EVENT_STATUS, ownsEvent, TERMINAL } from '@/features/events/status'
import type { EventItem } from '@/features/events/types'
import {
  apiFetch,
  errorMessage,
  firstFieldErrors,
  formErrors,
} from '@/lib/api-client'
import {
  formatAsTyped,
  formatMoney,
  formatPrice,
  nowAt,
  plural,
  toLocalInput,
} from '@/lib/format'
import { sumPrices, toCents } from '@/lib/money'
import { tierColor, tierRanks } from '@/lib/tier-colors'
import { KeyDot } from '@/features/seating/components/SeatMapKey'
import {
  AboutFields,
  CategoryField,
  DateFields,
  TitleField,
} from '../components/EventDetailFields'
import { SeatClosing } from '../components/SeatClosing'
import { eventPlaceholder } from '@/features/events/placeholder'
import {
  useEventSales,
  useUpdateEvent,
  useUpdateTierPrice,
  type EventPatch,
} from '../api'
import { usePageTitle } from '@/lib/use-page-title'
import { EVENT_SERVER_FIELD, ORGANIZER_NOTICE_HOURS } from '../constants'
import { priceError, validateDetails, type EventDetails } from '../create-event'
import { useAuth } from '@/features/auth/auth-store'

const FORM_TO_SERVER_FIELD = Object.fromEntries(
  Object.entries(EVENT_SERVER_FIELD).map(([server, form]) => [form, server]),
)

function initialValues(event: EventItem): EventDetails {
  return {
    title: event.title,
    description: event.description,
    photo: null,
    categoryId: event.category?.id ?? '',
    start: toLocalInput(event.start_datetime, event.time_zone),
    end: toLocalInput(event.end_datetime, event.time_zone),
    maxTickets: String(event.max_tickets_per_buyer),
  }
}

// Only the fields that really changed are sent, so an untouched date never
// sends the event back for approval
function diff(event: EventItem, values: EventDetails): EventPatch {
  const patch: EventPatch = {}
  if (values.title.trim() !== event.title) patch.title = values.title.trim()
  if (values.description.trim() !== event.description)
    patch.description = values.description.trim()
  if (values.photo) patch.photo = values.photo
  if (values.categoryId !== (event.category?.id ?? ''))
    patch.category = values.categoryId
  if (values.start !== toLocalInput(event.start_datetime, event.time_zone))
    patch.start_datetime = values.start
  if (values.end !== toLocalInput(event.end_datetime, event.time_zone))
    patch.end_datetime = values.end
  if (Number(values.maxTickets) !== event.max_tickets_per_buyer)
    patch.max_tickets_per_buyer = Number(values.maxTickets)
  return patch
}

const STEPS = ['Details', 'Review and save']

function EditForm({ event }: { event: EventItem }) {
  const [step, setStep] = useState(0)
  const categories = useCategories()
  const countries = useCountries()
  const update = useUpdateEvent(event.id)
  const isAdmin = useAuth().user?.role === 'admin'
  // Only what was typed is kept, so a field left alone follows the event when
  // it changes elsewhere
  const [edits, setEdits] = useState<Partial<EventDetails>>({})
  const values = { ...initialValues(event), ...edits }
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{
    tone: 'success' | 'error'
    text: string
  } | null>(null)

  const tiers = useTicketTiers(event.id)
  const tierList = tiers.data ?? []
  const sales = useEventSales(event.id)
  const updateTier = useUpdateTierPrice(event.id)
  // Prices as typed, by tier id; a tier not in here keeps its price
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const ranks = useMemo(
    () => tierRanks(tiers.data ?? [], (tier) => tier.id),
    [tiers.data],
  )
  const soldOf = (name: string) =>
    sales.data?.tiers.find((tier) => tier.name === name)
  const repriced = tierList.filter(
    (tier) =>
      prices[tier.id] !== undefined &&
      prices[tier.id].trim() !== '' &&
      toCents(prices[tier.id]) !== toCents(tier.price),
  )

  const patch = diff(event, values)
  const changed = Object.keys(patch).length > 0 || repriced.length > 0
  // An admin's own event never goes back to review
  const needsReview =
    !isAdmin &&
    event.status !== 'pending_approval' &&
    ('title' in patch ||
      'photo' in patch ||
      'category' in patch ||
      'start_datetime' in patch ||
      'end_datetime' in patch ||
      repriced.length > 0)
  const refundWhen = isAdmin ? 'when you save' : 'once an admin approves'

  async function handleSubmit(submit: FormEvent) {
    submit.preventDefault()
    if (step === 0) {
      const found = validate()
      setErrors(found)
      setNotice(null)
      if (Object.keys(found).length === 0) setStep(1)
      return
    }
    setSaving(true)
    try {
      // Prices first: each one is its own request, and a refused price
      // stops the save before the details change
      for (const tier of repriced) {
        try {
          await updateTier.mutateAsync({
            tierId: tier.id,
            price: sumPrices([prices[tier.id]]),
          })
        } catch (caught) {
          setErrors({
            [`price-${tier.id}`]:
              firstFieldErrors(caught).price ??
              errorMessage(caught, 'This price could not be saved.'),
          })
          setStep(0)
          return
        }
      }
      const saved = Object.keys(patch).length
        ? await update.mutateAsync(patch)
        : await apiFetch<EventItem>(`/events/${event.id}/`)
      setEdits({})
      setPrices({})
      setStep(0)
      setNotice({
        tone: 'success',
        text:
          saved.status === 'pending_approval' &&
          event.status !== 'pending_approval'
            ? 'Saved. The event is back with an admin for approval.'
            : 'Changes saved.',
      })
    } catch (caught) {
      const { fields, message } = formErrors(
        caught,
        'Your changes could not be saved.',
      )
      setErrors(
        Object.fromEntries(
          Object.entries(fields).map(([field, problem]) => [
            EVENT_SERVER_FIELD[field] ?? field,
            problem,
          ]),
        ),
      )
      if (message) setNotice({ tone: 'error', text: message })
      else setStep(0)
    } finally {
      setSaving(false)
    }
  }

  function validate() {
    const found = validateDetails(
      values,
      nowAt(event.time_zone),
      isAdmin ? 0 : ORGANIZER_NOTICE_HOURS,
    )
    // Like the backend, check only what the edit sends; a new start is
    // checked against the end too
    const sent = new Set(Object.keys(patch))
    if (sent.has('start_datetime')) sent.add('end_datetime')
    const limits = countries.data?.find((c) => c.code === event.venue?.country)
    const priceErrors = tierList
      .filter(
        (tier) =>
          prices[tier.id] !== undefined &&
          toCents(prices[tier.id]) !== toCents(tier.price),
      )
      .map((tier) => [`price-${tier.id}`, priceError(prices[tier.id], limits)])
      .filter(([, message]) => message)
    return Object.fromEntries([
      ...Object.entries(found).filter(([field]) =>
        sent.has(FORM_TO_SERVER_FIELD[field]),
      ),
      ...priceErrors,
    ])
  }

  // What a new price means for buyers who already paid
  function priceNote(tier: { name: string; price: string }, next: string) {
    const sold = soldOf(tier.name)?.kept ?? 0
    const was = formatMoney(tier.price, event.currency)
    const drop = toCents(tier.price) - toCents(next)
    if (drop > 0)
      return sold
        ? `Was ${was}. Buyers who paid more get the difference back ${refundWhen}: up to ${formatMoney(drop / 100, event.currency)} on each of the ${plural(sold, 'ticket')} sold.`
        : `Was ${was}. No tickets are sold yet, so nobody needs a refund.`
    return sold
      ? `Was ${was}. The ${plural(sold, 'ticket')} already sold keep their price; new buyers pay ${formatMoney(next, event.currency)}.`
      : `Was ${was}.`
  }

  const categoryName = (id: string) =>
    categories.data?.list.find((category) => category.id === id)?.name ?? '—'
  const changes: [string, string, string, string?][] = [
    ['title' in patch, 'Title', event.title, values.title.trim()],
    [
      'category' in patch,
      'Category',
      event.category?.name ?? '—',
      categoryName(values.categoryId),
    ],
    [
      'start_datetime' in patch,
      'Starts',
      formatAsTyped(toLocalInput(event.start_datetime, event.time_zone)),
      formatAsTyped(values.start),
    ],
    [
      'end_datetime' in patch,
      'Ends',
      formatAsTyped(toLocalInput(event.end_datetime, event.time_zone)),
      formatAsTyped(values.end),
    ],
    ['description' in patch, 'Description', 'Previous text', 'New text'],
    [
      'photo' in patch,
      'Photo',
      event.photo ? 'Previous photo' : 'No photo',
      values.photo?.name ?? '',
    ],
    [
      'max_tickets_per_buyer' in patch,
      'Tickets per buyer',
      String(event.max_tickets_per_buyer),
      values.maxTickets,
    ],
  ]
    .filter(([changedField]) => changedField)
    .map(([, ...rest]) => rest as [string, string, string])
  for (const tier of repriced)
    changes.push([
      `${tier.name} price`,
      formatMoney(tier.price, event.currency),
      formatMoney(prices[tier.id], event.currency),
      priceNote(tier, prices[tier.id]),
    ])

  const details = {
    values,
    errors,
    onChange: (change: Partial<EventDetails>) =>
      setEdits((current) => ({ ...current, ...change })),
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <UnsavedChanges when={changed} />
      <Steps
        title={
          <>
            Edit <span className="font-turn">the event.</span>
          </>
        }
        steps={STEPS}
        current={step}
        reached={1}
        onJump={(target) => target === 0 && setStep(0)}
        note="The venue and seat map are fixed once seats are on sale."
        footer={
          <>
            {step === 1 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep(0)}
              >
                Back
              </Button>
            ) : (
              <ButtonLink
                variant="outline"
                to={isAdmin ? '/admin/events' : '/organizer/events'}
              >
                {isAdmin ? 'Back to events' : 'Back to my events'}
              </ButtonLink>
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={!changed || saving}
            >
              {step === 0
                ? 'Review changes'
                : saving
                  ? 'Saving…'
                  : needsReview
                    ? 'Save and send for review'
                    : 'Save changes'}
            </Button>
          </>
        }
      >
        {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        {needsReview && (
          <Notice tone="warning">
            Changing the title, photo, category, dates or a ticket price sends
            the event back to an admin for approval. It comes off sale until
            it's approved again. Buyers keep their tickets either way.
          </Notice>
        )}
        {step === 0 ? (
          <>
            <h2 className="font-display text-3xl">Details</h2>
            <TitleField {...details} />
            <CategoryField
              {...details}
              categories={(categories.data?.list ?? []).filter(
                (category) =>
                  !category.admin_only || category.id === event.category?.id,
              )}
            />
            <DateFields {...details} timeZone={event.time_zone} />
            <AboutFields
              {...details}
              savedPhoto={event.photo}
              ticketsNote=" Tickets already sold aren't affected."
            />

            <h3 className="mt-2 font-display text-2xl">Ticket prices</h3>
            <p className="-mt-2 text-sm text-muted-foreground">
              Tiers are fixed once seats are on sale, so they can’t be added or
              removed here. A price can change: buyers who already paid keep
              their price, and a lower price refunds them the difference. A free
              tier stays free.
            </p>
            {failedToLoad(tiers) ? (
              <LoadError
                query={tiers}
                fallback="The ticket tiers could not be loaded."
              />
            ) : (
              <TableFrame>
                <thead>
                  <tr>
                    <th scope="col">Tier</th>
                    <th scope="col">
                      Price
                      {event.currency
                        ? ` (${event.currency.toUpperCase()})`
                        : ''}
                    </th>
                    <th scope="col" className="num">
                      Places
                    </th>
                    <th scope="col" className="num">
                      Sold
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tierList
                    .toSorted((a, b) => ranks.get(a.id)! - ranks.get(b.id)!)
                    .map((tier) => {
                      const typed = prices[tier.id]
                      const error = errors[`price-${tier.id}`]
                      const moved = repriced.includes(tier)
                      const counts = soldOf(tier.name)
                      return (
                        <tr key={tier.id}>
                          <td>
                            <span className="flex items-center gap-2 font-semibold">
                              <KeyDot
                                color={tierColor(ranks.get(tier.id) ?? 0)}
                              />
                              {tier.name}
                            </span>
                          </td>
                          <td className="min-w-48">
                            {toCents(tier.price) === 0 ? (
                              formatPrice(tier.price, event.currency)
                            ) : (
                              <>
                                <Input
                                  id={`price-${tier.id}`}
                                  aria-label={`${tier.name} price`}
                                  aria-invalid={Boolean(error)}
                                  aria-describedby={
                                    error || moved
                                      ? `price-${tier.id}-note`
                                      : undefined
                                  }
                                  inputMode="decimal"
                                  className="w-36"
                                  value={typed ?? tier.price}
                                  onChange={(e) =>
                                    setPrices((current) => ({
                                      ...current,
                                      [tier.id]: e.target.value,
                                    }))
                                  }
                                />
                                {(error || moved) && (
                                  <p
                                    id={`price-${tier.id}-note`}
                                    className={
                                      error
                                        ? 'mt-1.5 text-sm text-danger'
                                        : 'mt-1.5 max-w-sm text-sm text-muted-foreground'
                                    }
                                  >
                                    {error ?? priceNote(tier, typed)}
                                  </p>
                                )}
                              </>
                            )}
                          </td>
                          <td className="num tabular">
                            {counts ? counts.capacity.toLocaleString() : '—'}
                          </td>
                          <td className="num tabular">
                            {counts ? counts.kept.toLocaleString() : '—'}
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </TableFrame>
            )}
          </>
        ) : (
          <>
            <h2 className="font-display text-3xl">Check what changes</h2>
            <dl className="flex flex-col">
              {changes.map(([term, before, after, note]) => (
                <div
                  key={term}
                  className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border py-3"
                >
                  <dt className="w-36 shrink-0 text-sm font-semibold">
                    {term}
                  </dt>
                  <dd className="min-w-0 flex-1">
                    <span className="text-muted-foreground line-through">
                      {before}
                    </span>{' '}
                    → {after}
                    {note && (
                      <span className="mt-1 block text-sm text-muted-foreground">
                        {note}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </Steps>
    </form>
  )
}

export function EditEventPage() {
  const { id } = useParams()
  const event = useEvent(id)
  const user = useAuth().user
  const [tab, setTab] = useState<'details' | 'seats'>('details')
  usePageTitle(event.data ? `Edit: ${event.data.title}` : 'Edit event')

  // Public events load for anyone, but only their organizer edits them
  const placeholder = eventPlaceholder(id, event, {
    refused: Boolean(user && event.data && !ownsEvent(event.data, user)),
    loading: <LoadingBlock label="Loading event" className="h-96" />,
  })
  if (placeholder || !event.data) return placeholder

  const item = event.data
  const status = EVENT_STATUS[item.status]

  return (
    <div className="flex flex-col gap-6">
      <p className="flex flex-wrap items-center gap-3">
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        <span className="font-semibold">{item.title}</span>
      </p>
      <SentBackNotice event={item} />
      {TERMINAL.includes(item.status) ? (
        <Notice>
          A {status.label.toLowerCase()} event can no longer be edited.
        </Notice>
      ) : (
        <>
          <Segmented
            look="underline"
            label="Edit"
            options={[
              { value: 'details', label: 'Details' },
              { value: 'seats', label: 'Seats' },
            ]}
            current={tab}
            onChange={setTab}
          />
          {tab === 'seats' && (
            <SeatClosing eventId={item.id} currency={item.currency} />
          )}
          {/* Hidden, not unmounted: what was typed survives a look at the seats.
              Keyed by id, not updated_at: a save must not remount the form and drop its notice */}
          <div hidden={tab !== 'details'}>
            <EditForm key={item.id} event={item} />
          </div>
        </>
      )}
    </div>
  )
}
