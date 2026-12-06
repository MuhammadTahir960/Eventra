import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ErrorSummary, type ErrorItem } from '@/components/ErrorSummary'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { Steps } from '@/components/Steps'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import {
  useCategories,
  useCountries,
  useLeagues,
  usePartners,
  useTeams,
  useVenues,
} from '@/features/catalog/hooks'
import { useAuth } from '@/features/auth/auth-store'
import { VenueMapPreview } from '@/features/seating/components/VenueMapPreview'
import { useVenueTemplate } from '@/features/seating/hooks'
import { summarizeSections } from '@/features/seating/layout/summary'
import { ApiError, errorMessage, firstFieldErrors } from '@/lib/api-client'
import {
  countryName,
  formatMoney,
  nowAt,
  formatAsTyped,
  toLocalInput,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { isUuid } from '@/lib/ids'
import { TierEditor } from '../components/TierEditor'
import {
  CreateEventError,
  emptyProgress,
  newTierKey,
  submitEvent,
  suggestTiersFromSections,
  validateDraft,
  type CreateProgress,
  type DraftErrors,
  type EventDraft,
  type TierDraft,
} from '../create-event'
import { MAX_TIERS, tierColor } from '@/lib/tier-colors'
import {
  CREATE_EVENT_STEPS,
  CREATE_STAGE_LABEL,
  DEFAULT_TICKETS_PER_BUYER,
  DETAILS_STEP_FIELDS,
  EVENT_SERVER_FIELD,
  MAX_TICKETS_PER_BUYER,
  ORGANIZER_NOTICE_HOURS,
} from '../constants'
import { usePageTitle } from '@/lib/use-page-title'

// Where each validation message lives on the page, for the error summary
function fieldIdFor(key: string): string {
  const fixed: Record<string, string> = {
    title: 'event-title',
    category: 'event-category',
    description: 'event-description',
    maxTickets: 'event-max-tickets',
    start: 'event-start',
    end: 'event-end',
    tiers: 'tiers',
    sections: 'section-assignments',
    home_team: 'event-home-team',
    away_team: 'event-away-team',
  }
  return fixed[key] ?? key
}

const stepOf = (key: string) => (DETAILS_STEP_FIELDS.has(key) ? 1 : 2)

function blankDraft(): EventDraft {
  return {
    categoryId: '',
    title: '',
    description: '',
    start: '',
    end: '',
    tiers: [{ key: newTierKey(), name: '', price: '' }],
    maxTickets: String(DEFAULT_TICKETS_PER_BUYER),
    assignments: {},
  }
}

export function CreateEventPage() {
  usePageTitle('Create event')
  const [params, setParams] = useSearchParams()
  const venues = useVenues()
  const countries = useCountries()
  const categories = useCategories()
  // Sports fixtures are curated centrally: only admins may create them
  const isAdmin = useAuth().user?.role === 'admin'
  const teams = useTeams(isAdmin)
  const leagues = useLeagues(isAdmin)
  const partners = usePartners(isAdmin)

  // The chosen venue lives in the URL so a reload keeps it. It is only used
  // if it is a real venue from the list.
  const requested = params.get('venue')
  const venue = isUuid(requested) ? venues.data?.byId.get(requested) : undefined
  const template = useVenueTemplate(venue?.id)
  // The pickers' minimum: when the page opened, on the venue's clock (the
  // submit check uses the real time)
  const [openedAt] = useState(() => new Date().toISOString())
  const venueNow = venue ? toLocalInput(openedAt, venue.time_zone) : undefined

  const [draft, setDraft] = useState<EventDraft>(blankDraft)
  const [activeKey, setActiveKey] = useState(() => draft.tiers[0].key)
  const [errors, setErrors] = useState<DraftErrors>({})
  const [focusKey, setFocusKey] = useState(0)
  const [phase, setPhase] = useState<'idle' | 'working' | 'done'>('idle')
  const [failure, setFailure] = useState<CreateEventError | null>(null)
  const progress = useRef<CreateProgress>(emptyProgress())
  // True once the event exists on the server; the form is then locked
  const [created, setCreated] = useState(false)
  const [step, setStep] = useState(0)
  const [reached, setReached] = useState(0)
  // Shown on the "Event created" screen; the progress ref is only for retries
  const [createdEvent, setCreatedEvent] = useState<{
    id: string
    live: boolean
  } | null>(null)

  const sections = useMemo(
    () => (template.data ? summarizeSections(template.data) : []),
    [template.data],
  )
  const sectionNames = useMemo(() => sections.map((s) => s.name), [sections])
  const seatCount = template.data?.length ?? 0

  const suggestion = useMemo(
    () => suggestTiersFromSections(sectionNames),
    [sectionNames],
  )
  const pristine =
    draft.tiers.length === 1 &&
    !draft.tiers[0].name &&
    !draft.tiers[0].price &&
    Object.keys(draft.assignments).length === 0

  // Colour and label each section by the tier it was given
  const { sectionColors, sectionHints } = useMemo(() => {
    const colors: Record<string, string> = {}
    const hints: Record<string, string> = {}
    for (const [section, tierKey] of Object.entries(draft.assignments)) {
      const index = draft.tiers.findIndex((tier) => tier.key === tierKey)
      if (index >= 0) {
        colors[section] = tierColor(index)
        hints[section] =
          `${draft.tiers[index].name || `tier ${index + 1}`} tier`
      }
    }
    return { sectionColors: colors, sectionHints: hints }
  }, [draft.assignments, draft.tiers])

  const locked = phase === 'working' || created

  function patch(changes: Partial<EventDraft>) {
    setDraft((current) => ({ ...current, ...changes }))
  }

  function chooseVenue(id: string) {
    setParams(id ? { venue: id } : {}, { replace: true })
    // Sections differ between venues, so earlier assignments no longer apply
    patch({ assignments: {} })
  }

  function updateTier(
    key: string,
    changes: Partial<Pick<TierDraft, 'name' | 'price'>>,
  ) {
    setDraft((current) => ({
      ...current,
      tiers: current.tiers.map((tier) =>
        tier.key === key ? { ...tier, ...changes } : tier,
      ),
    }))
  }

  function addTier() {
    const tier = { key: newTierKey(), name: '', price: '' }
    setDraft((current) => ({ ...current, tiers: [...current.tiers, tier] }))
    setActiveKey(tier.key)
  }

  function removeTier(key: string) {
    setDraft((current) => {
      const tiers = current.tiers.filter((tier) => tier.key !== key)
      const assignments = Object.fromEntries(
        Object.entries(current.assignments).filter(
          ([, value]) => value !== key,
        ),
      )
      return { ...current, tiers, assignments }
    })
    if (activeKey === key) {
      const next = draft.tiers.find((tier) => tier.key !== key)
      if (next) setActiveKey(next.key)
    }
  }

  function assign(section: string, tierKey: string) {
    setDraft((current) => {
      const assignments = { ...current.assignments }
      if (tierKey) assignments[section] = tierKey
      else delete assignments[section]
      return { ...current, assignments }
    })
  }

  // Clicking a section on the map gives it the selected tier (or clears it)
  function handleMapClick(section: string) {
    assign(section, draft.assignments[section] === activeKey ? '' : activeKey)
  }

  function applySuggestion() {
    if (!suggestion) return
    setDraft((current) => ({
      ...current,
      tiers: suggestion.tiers,
      assignments: suggestion.assignments,
    }))
    setActiveKey(suggestion.tiers[0].key)
  }

  async function run() {
    if (!venue) return
    setFailure(null)
    setPhase('working')
    try {
      await submitEvent({ venueId: venue.id, draft }, progress.current)
      setCreated(true)
      const { eventId, eventStatus } = progress.current
      if (eventId)
        setCreatedEvent({ id: eventId, live: eventStatus === 'approved' })
      setPhase('done')
    } catch (caught) {
      setPhase('idle')
      setCreated(Boolean(progress.current.eventId))
      if (!(caught instanceof CreateEventError)) return

      // Problems with the event's own fields go back onto those fields
      const inner = caught.cause
      if (
        caught.step === 'event' &&
        inner instanceof ApiError &&
        inner.status === 400
      ) {
        const server = firstFieldErrors(inner)
        const serverErrors: DraftErrors = {}
        for (const [backend, field] of Object.entries(EVENT_SERVER_FIELD)) {
          if (server[backend]) serverErrors[field] = server[backend]
        }
        if (Object.keys(serverErrors).length > 0) {
          setErrors(serverErrors)
          setStep(1)
          setFocusKey((key) => key + 1)
          return
        }
      }
      setFailure(caught)
    }
  }

  function check(): DraftErrors {
    return validateDraft(
      draft,
      sectionNames,
      countries.data?.find((country) => country.code === venue?.country),
      venue ? nowAt(venue.time_zone) : new Date(),
      isAdmin ? 0 : ORGANIZER_NOTICE_HOURS,
    )
  }

  function go(next: number) {
    setStep(next)
    setReached((most) => Math.max(most, next))
    window.scrollTo?.(0, 0)
  }

  // Continue checks only the step being left
  function next() {
    if (step === 0) {
      if (venue && seatCount > 0) go(1)
      return
    }
    const mine = Object.fromEntries(
      Object.entries(check()).filter(([key]) => stepOf(key) === step),
    )
    setErrors(mine)
    if (Object.keys(mine).length > 0) {
      setFocusKey((key) => key + 1)
      return
    }
    go(step + 1)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (step < CREATE_EVENT_STEPS.length - 1) return next()
    // After a partial failure, retry continues from the failed step
    if (created) {
      void run()
      return
    }
    const found = check()
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setStep(Math.min(...Object.keys(found).map(stepOf)))
      setFocusKey((key) => key + 1)
      return
    }
    void run()
  }

  function startAnother() {
    progress.current = emptyProgress()
    const fresh = blankDraft()
    setDraft(fresh)
    setActiveKey(fresh.tiers[0].key)
    setErrors({})
    setFailure(null)
    setCreated(false)
    setCreatedEvent(null)
    setPhase('idle')
    setStep(0)
    setReached(0)
  }

  const summary: ErrorItem[] = Object.entries(errors)
    .filter(([key]) => stepOf(key) === step)
    .map(([key, message]) => ({
      fieldId: fieldIdFor(key),
      message,
    }))

  if (phase === 'done' && createdEvent) {
    const live = createdEvent.live
    return (
      <section className="flex max-w-xl flex-col gap-4">
        <h1 className="font-display text-[clamp(2rem,4vw,2.5rem)] leading-tight">
          Event created
        </h1>
        <Notice tone="success">
          {live
            ? 'Your event is live and its seats are ready to book.'
            : 'Your event was submitted for admin approval. It goes on sale once approved.'}
        </Notice>
        <div className="flex flex-wrap gap-3">
          <ButtonLink
            variant="primary"
            size="lg"
            to={`/events/${createdEvent.id}`}
          >
            View event
          </ButtonLink>
          <Button variant="outline" size="lg" onClick={startAnother}>
            Create another
          </Button>
        </div>
      </section>
    )
  }

  const noSeats = template.isSuccess && seatCount === 0
  const currency = countries.data?.find(
    (country) => country.code === venue?.country,
  )?.currency
  const typeSwitch = isAdmin && (
    <fieldset className="flex flex-col gap-2" disabled={locked}>
      <legend className="mb-1.5 text-sm font-medium">Type</legend>
      <div className="inline-flex w-fit rounded-full border border-border bg-card p-1">
        {(['general', 'match'] as const).map((type) => {
          const active = (type === 'match') === Boolean(draft.match)
          return (
            <button
              key={type}
              type="button"
              aria-pressed={active}
              onClick={() =>
                patch({
                  match:
                    type === 'match'
                      ? { leagueId: '', homeTeamId: '', awayTeamId: '' }
                      : null,
                })
              }
              className={
                active
                  ? 'h-8 rounded-full bg-ink px-4 text-sm text-sand'
                  : 'h-8 rounded-full px-4 text-sm text-muted-foreground hover:text-foreground'
              }
            >
              {type === 'general' ? 'Event' : 'Sports match'}
            </button>
          )
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        Only admins can list matches.
      </p>
    </fieldset>
  )
  const review: [string, string, number][] = venue
    ? [
        ['Venue', `${venue.name}, ${venue.city}`, 0],
        [
          'Title',
          [
            draft.title,
            categories.data?.list.find((c) => c.id === draft.categoryId)?.name,
          ]
            .filter(Boolean)
            .join(' · '),
          1,
        ],
        [
          'When',
          `${formatAsTyped(draft.start)} to ${formatAsTyped(draft.end)}, at the venue`,
          1,
        ],
        [
          'Tickets',
          draft.tiers
            .map(
              (tier, index) =>
                `${tier.name || `Tier ${index + 1}`} ${tier.price && currency ? formatMoney(tier.price, currency) : tier.price}`,
            )
            .join(' · '),
          2,
        ],
        ['Per buyer', `Up to ${draft.maxTickets} tickets`, 1],
      ]
    : []

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Steps
        title={
          <>
            Create <span className="font-turn">an event.</span>
          </>
        }
        steps={CREATE_EVENT_STEPS}
        current={step}
        reached={created ? 3 : reached}
        onJump={(target) => !locked && setStep(target)}
        note="Nothing is public until an admin approves it."
        footer={
          <>
            {step > 0 && !locked ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep(step - 1)}
              >
                Back
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={
                phase === 'working' ||
                (step === 0 && (!venue || seatCount === 0))
              }
            >
              {step < CREATE_EVENT_STEPS.length - 1
                ? `Continue to ${CREATE_EVENT_STEPS[step + 1].toLowerCase()}`
                : phase === 'working'
                  ? 'Creating…'
                  : created
                    ? 'Retry'
                    : isAdmin
                      ? 'Create event'
                      : 'Submit for review'}
            </Button>
          </>
        }
      >
        <ErrorSummary errors={summary} focusKey={focusKey} />

        {step === 0 && (
          <>
            <h2 className="font-display text-3xl">Where is it?</h2>
            {typeSwitch}
            {venues.isError && (
              <Notice tone="error">
                Could not load venues. Reload to try again.
              </Notice>
            )}
            <ul aria-label="Venue" className="grid gap-2.5 sm:grid-cols-2">
              {venues.data?.list.map((item) => {
                const chosen = item.id === venue?.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => chooseVenue(item.id)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 rounded-2xl border px-4 py-3.5 text-left',
                        chosen
                          ? 'border-transparent bg-flame-tint shadow-[inset_4px_0_0_var(--flame)]'
                          : 'border-border bg-card shadow-(--card-shadow) hover:bg-muted',
                      )}
                    >
                      <span className="font-semibold">{item.name}</span>
                      <span className="tabular text-[13px] text-muted-foreground">
                        {item.city}, {countryName(item.country)} ·{' '}
                        {item.capacity.toLocaleString()} seats
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {venues.isPending && (
              <p role="status" className="text-sm text-muted-foreground">
                Loading venues…
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              Not listed?{' '}
              <Link
                to={isAdmin ? '/admin/venues/new' : '/organizer/venue-requests'}
                className="link"
              >
                {isAdmin ? 'Add a venue' : 'Ask for a venue'}
              </Link>
              . Prices are in the venue’s currency.
            </p>
            {template.isPending && venue && (
              <p role="status" className="text-sm text-muted-foreground">
                Loading seat map…
              </p>
            )}
            {template.isError && (
              <Notice tone="error">
                {errorMessage(
                  template.error,
                  'Could not load this venue’s seat map.',
                )}
              </Notice>
            )}
            {noSeats && (
              <Notice>
                This venue has no seat map yet, so events here can't have
                assigned seating. Ask an admin to set up its seats first.
              </Notice>
            )}
            {venue && template.isSuccess && seatCount > 0 && (
              <>
                <p className="text-sm">
                  {venue.address}, {venue.city} ·{' '}
                  <span className="tabular">{seatCount}</span> seats in{' '}
                  <span className="tabular">{sections.length}</span>{' '}
                  {sections.length === 1 ? 'section' : 'sections'}
                </p>
                <VenueMapPreview
                  seats={template.data}
                  shape={venue.layout_shape}
                  showTable={false}
                />
              </>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <h2 className="font-display text-3xl">What is it, and when?</h2>
            <FormField id="event-title" label="Title" error={errors.title}>
              {(control) => (
                <Input
                  {...control}
                  value={draft.title}
                  maxLength={100}
                  disabled={locked}
                  onChange={(event) => patch({ title: event.target.value })}
                />
              )}
            </FormField>

            {isAdmin && (
              <fieldset className="flex flex-col gap-4" disabled={locked}>
                <legend className="sr-only">Match and payment</legend>
                {draft.match && (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <FormField id="event-league" label="League (optional)">
                      {(control) => (
                        <NativeSelect
                          {...control}
                          value={draft.match?.leagueId ?? ''}
                          onChange={(event) =>
                            draft.match &&
                            patch({
                              match: {
                                ...draft.match,
                                leagueId: event.target.value,
                              },
                            })
                          }
                        >
                          <option value="">No league</option>
                          {[...(leagues.data?.values() ?? [])].map((league) => (
                            <option key={league.id} value={league.id}>
                              {league.name}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </FormField>
                    {(['homeTeamId', 'awayTeamId'] as const).map((side) => (
                      <FormField
                        key={side}
                        id={
                          side === 'homeTeamId'
                            ? 'event-home-team'
                            : 'event-away-team'
                        }
                        label={
                          side === 'homeTeamId' ? 'Home team' : 'Away team'
                        }
                        error={
                          side === 'homeTeamId'
                            ? errors.home_team
                            : errors.away_team
                        }
                      >
                        {(control) => (
                          <NativeSelect
                            {...control}
                            value={draft.match?.[side] ?? ''}
                            onChange={(event) =>
                              draft.match &&
                              patch({
                                match: {
                                  ...draft.match,
                                  [side]: event.target.value,
                                },
                              })
                            }
                          >
                            <option value="">Select a team</option>
                            {[...(teams.data?.values() ?? [])].map((team) => (
                              <option key={team.id} value={team.id}>
                                {team.name}
                              </option>
                            ))}
                          </NativeSelect>
                        )}
                      </FormField>
                    ))}
                  </div>
                )}
                <FormField
                  id="event-payee"
                  label="Who gets paid"
                  hint="With no Partner, Eventra keeps the ticket money."
                >
                  {(control) => (
                    <NativeSelect
                      {...control}
                      value={draft.payeePartnerId ?? ''}
                      onChange={(event) =>
                        patch({ payeePartnerId: event.target.value })
                      }
                    >
                      <option value="">No one (Eventra keeps it)</option>
                      {partners.data?.map((partner) => (
                        <option key={partner.id} value={partner.id}>
                          {partner.name}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              </fieldset>
            )}

            <FormField
              id="event-category"
              label="Category"
              error={errors.category}
            >
              {(control) => (
                <NativeSelect
                  {...control}
                  value={draft.categoryId}
                  disabled={locked}
                  onChange={(event) =>
                    patch({ categoryId: event.target.value })
                  }
                >
                  <option value="">Select a category</option>
                  {categories.data?.list
                    .filter((category) => isAdmin || !category.admin_only)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </NativeSelect>
              )}
            </FormField>

            <FormField
              id="event-description"
              label="Description"
              error={errors.description}
            >
              {(control) => (
                <Textarea
                  {...control}
                  value={draft.description}
                  maxLength={5000}
                  disabled={locked}
                  onChange={(event) =>
                    patch({ description: event.target.value })
                  }
                />
              )}
            </FormField>

            <FormField
              id="event-max-tickets"
              label="Tickets per buyer"
              hint={`The most one account can buy for this event (1 to ${MAX_TICKETS_PER_BUYER}).`}
              error={errors.maxTickets}
            >
              {(control) => (
                <Input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_TICKETS_PER_BUYER}
                  className="sm:w-40"
                  value={draft.maxTickets}
                  disabled={locked}
                  onChange={(event) =>
                    patch({ maxTickets: event.target.value })
                  }
                />
              )}
            </FormField>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="event-start" label="Starts" error={errors.start}>
                {(control) => (
                  <Input
                    {...control}
                    type="datetime-local"
                    value={draft.start}
                    min={venueNow}
                    disabled={locked}
                    onChange={(event) => patch({ start: event.target.value })}
                  />
                )}
              </FormField>
              <FormField id="event-end" label="Ends" error={errors.end}>
                {(control) => (
                  <Input
                    {...control}
                    type="datetime-local"
                    value={draft.end}
                    min={draft.start || venueNow}
                    disabled={locked}
                    onChange={(event) => patch({ end: event.target.value })}
                  />
                )}
              </FormField>
            </div>
            {venue && (
              <p className="text-sm text-muted-foreground">
                Times are local to the venue ({venue.time_zone}).
              </p>
            )}
            {venue && (
              <p className="text-sm text-muted-foreground">
                Times are local to the venue ({venue.time_zone}).
              </p>
            )}
          </>
        )}

        {step === 2 && venue && template.isSuccess && (
          <>
            <h2 className="font-display text-3xl">Price each section</h2>
            <p className="text-muted-foreground">
              {venue.name} has {sections.length}{' '}
              {sections.length === 1 ? 'section' : 'sections'}. Put each in a
              tier; one tier can cover several. Click a section on the map to
              give it the selected tier.
            </p>
            <VenueMapPreview
              seats={template.data}
              shape={venue.layout_shape}
              sectionColors={sectionColors}
              sectionHints={sectionHints}
              onSectionSelect={locked ? undefined : handleMapClick}
              showTable={false}
            />
            <ul
              aria-label="Tier colours"
              className="flex flex-wrap gap-x-4 gap-y-1 text-sm"
            >
              {draft.tiers.map((tier, index) => (
                <li key={tier.key} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-3 rounded-full border"
                    style={{ background: tierColor(index) }}
                  />
                  {tier.name || `Tier ${index + 1}`}
                </li>
              ))}
            </ul>
            <TierEditor
              currency={currency}
              tiers={draft.tiers}
              activeKey={activeKey}
              assignments={draft.assignments}
              sections={sections}
              errors={errors}
              disabled={locked}
              onSuggest={suggestion && pristine ? applySuggestion : null}
              onActiveChange={setActiveKey}
              onTierChange={updateTier}
              onAddTier={addTier}
              onRemoveTier={removeTier}
              onAssign={assign}
            />
            {draft.tiers.length >= MAX_TIERS && (
              <p className="text-xs text-muted-foreground">
                You can add up to {MAX_TIERS} tiers.
              </p>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="font-display text-3xl">Check it, then send it in</h2>
            {created && !failure && <Notice>Finishing setup…</Notice>}
            {failure && (
              <Notice tone="error">
                {failure.step === 'event'
                  ? `The event could not be created: ${failure.message}`
                  : `The event was created, but ${CREATE_STAGE_LABEL[failure.step]} failed: ${failure.message} Retry to finish; nothing will be duplicated.`}
              </Notice>
            )}
            <dl className="flex flex-col">
              {review.map(([term, value, target]) => (
                <div
                  key={term}
                  className="flex flex-wrap items-start gap-x-4 gap-y-1 border-t border-border py-3"
                >
                  <dt className="w-32 shrink-0 text-sm font-semibold">
                    {term}
                  </dt>
                  <dd className="min-w-0 flex-1">{value || '—'}</dd>
                  {!locked && (
                    <button
                      type="button"
                      onClick={() => setStep(target)}
                      className="link text-sm"
                    >
                      Change
                      <span className="sr-only"> {term.toLowerCase()}</span>
                    </button>
                  )}
                </div>
              ))}
            </dl>
            {!isAdmin && (
              <p className="border-l-[3px] border-flame pl-3 text-sm text-muted-foreground">
                An Eventra admin reviews it, usually within a day. Submit at
                least {ORGANIZER_NOTICE_HOURS} hours before it starts.
              </p>
            )}
          </>
        )}
      </Steps>
    </form>
  )
}
