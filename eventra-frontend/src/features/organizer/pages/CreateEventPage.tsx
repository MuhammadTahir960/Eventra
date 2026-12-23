import { PageHeader } from '@/components/PageHeader'
import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react'
import { LazyVenueMap } from '@/features/seating/map/LazyVenueMap'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { Link, useSearchParams } from 'react-router-dom'
import { ErrorSummary, type ErrorItem } from '@/components/ErrorSummary'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { Segmented } from '@/components/Segmented'
import { QueueItem } from '@/components/Workbench'
import { Steps } from '@/components/Steps'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { NativeSelect } from '@/components/ui/native-select'
import {
  useCategories,
  useCountries,
  useLeagues,
  usePartners,
  useTeams,
  useVenues,
} from '@/features/catalog/hooks'
import { useAuth } from '@/features/auth/auth-store'
import { useVenueLayout, useVenueLayouts } from '@/features/seating/hooks'
import {
  placesIn,
  placesOf,
  sectionOfKey,
  sectionsOf,
  type SeatPlace,
  type Section,
} from '@/features/seating/map/core'
import type { SectionLook } from '@/features/seating/map/VenueMap'
import { ApiError, firstFieldErrors } from '@/lib/api-client'
import {
  countryName,
  formatMoney,
  nowAt,
  plural,
  formatAsTyped,
  toLocalInput,
} from '@/lib/format'
import { isUuid } from '@/lib/ids'
import {
  AboutFields,
  CategoryField,
  DateFields,
  TitleField,
} from '../components/EventDetailFields'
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
import { KeyDot } from '@/features/seating/components/SeatMapKey'
import { eventSeatColor, eventSectionLook } from '@/features/seating/map/look'
import { MAX_TIERS, tierColor, tierRanks } from '@/lib/tier-colors'
import {
  CREATE_EVENT_STEPS,
  CREATE_STAGE_LABEL,
  DEFAULT_TICKETS_PER_BUYER,
  DETAILS_STEP_FIELDS,
  EVENT_SERVER_FIELD,
  ORGANIZER_NOTICE_HOURS,
} from '../constants'
import { usePageTitle } from '@/lib/use-page-title'

// Leaflet only loads once the wizard shows a map

type MapTool = 'price' | 'section' | 'seat'
const TOOL_HINT: Record<MapTool, string> = {
  price:
    'Pick a tier, then click sections to give them its price. Click again to clear.',
  section:
    'Click a section to close it for this event, and again to reopen it.',
  seat: 'Zoom in and click single seats to close or reopen them, for example seats behind the stage.',
}

// Where each validation message lives on the page, for the error summary
function fieldIdFor(key: string): string {
  const fixed: Record<string, string> = {
    title: 'event-title',
    category: 'event-category',
    description: 'event-description',
    photo: 'event-photo',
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
    closedSections: [],
    closedSeats: [],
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
  const layouts = useVenueLayouts(venue?.id)
  // The chosen seat map, also in the URL; the venue's first one by default
  const requestedLayout = params.get('layout')
  const layoutSummary =
    layouts.data?.find((l) => l.id === requestedLayout) ?? layouts.data?.[0]
  const template = useVenueLayout(venue?.id, layoutSummary?.id)
  // The pickers' minimum: when the page opened, on the venue's clock (the
  // submit check uses the real time)
  const [openedAt] = useState(() => new Date().toISOString())
  const country = countries.data?.find((c) => c.code === venue?.country)
  const currency = country?.currency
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

  const [tool, setTool] = useState<MapTool>('price')
  const allSections = useMemo(
    () => (template.data ? sectionsOf(template.data.layout) : []),
    [template.data],
  )
  // Closed sections get no seats, so they need no price
  const sections = useMemo(
    () =>
      allSections
        .filter((el) => !draft.closedSections.includes(el.name))
        .map((el) => ({ name: el.name, seats: placesIn(el) })),
    [allSections, draft.closedSections],
  )
  const sectionNames = useMemo(() => sections.map((s) => s.name), [sections])
  const seatCount = placesOf(allSections)
  const forSale =
    sections.reduce((sum, s) => sum + s.seats, 0) - draft.closedSeats.length

  const suggestion = useMemo(
    () => suggestTiersFromSections(sectionNames),
    [sectionNames],
  )
  const pristine =
    draft.tiers.length === 1 &&
    !draft.tiers[0].name &&
    !draft.tiers[0].price &&
    Object.keys(draft.assignments).length === 0

  const locked = phase === 'working' || created

  function patch(changes: Partial<EventDraft>) {
    setDraft((current) => ({ ...current, ...changes }))
  }

  function chooseVenue(id: string) {
    setParams(id ? { venue: id } : {}, { replace: true })
    // Sections differ between seat maps, so earlier choices no longer apply
    patch({ assignments: {}, closedSections: [], closedSeats: [] })
  }

  function chooseLayout(id: string) {
    if (!venue) return
    setParams({ venue: venue.id, layout: id }, { replace: true })
    patch({ assignments: {}, closedSections: [], closedSeats: [] })
  }

  function toggleSection(name: string) {
    setDraft((current) => {
      const closing = !current.closedSections.includes(name)
      const assignments = { ...current.assignments }
      if (closing) delete assignments[name]
      return {
        ...current,
        assignments,
        closedSections: closing
          ? [...current.closedSections, name]
          : current.closedSections.filter((n) => n !== name),
        // A closed section has no seats left to close one by one
        closedSeats: current.closedSeats.filter(
          (key) => sectionOfKey(key) !== name,
        ),
      }
    })
  }

  function toggleSeat(place: SeatPlace) {
    setDraft((current) => ({
      ...current,
      closedSeats: current.closedSeats.includes(place.key)
        ? current.closedSeats.filter((key) => key !== place.key)
        : [...current.closedSeats, place.key],
    }))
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

  // A click on the map: price, close or reopen the section, per the tool
  function handleMapClick(el: Section) {
    if (locked) return
    if (tool === 'section') return toggleSection(el.name)
    if (draft.closedSections.includes(el.name)) return
    assign(el.name, draft.assignments[el.name] === activeKey ? '' : activeKey)
  }

  const closedSeatSet = useMemo(
    () => new Set(draft.closedSeats),
    [draft.closedSeats],
  )
  // Dearest first, as the review card and the buyer's map colour them
  const ranks = useMemo(
    () => tierRanks(draft.tiers, (tier) => tier.key),
    [draft.tiers],
  )
  // A section's tier colour; none until it has a price
  const colorOf = useCallback(
    (section: string) => {
      const rank = ranks.get(draft.assignments[section] ?? '')
      return rank === undefined ? undefined : tierColor(rank)
    },
    [ranks, draft.assignments],
  )
  // As buyers will see it: nothing is sold yet, so every place is free
  const look = useCallback(
    (el: Section): SectionLook =>
      eventSectionLook({
        color: colorOf(el.name),
        left: 1,
        closed: draft.closedSections.includes(el.name),
      }),
    [colorOf, draft.closedSections],
  )
  // Seats closed one by one, or with their whole section, are hollow rings
  const seatColor = useCallback(
    (place: SeatPlace) =>
      eventSeatColor(
        closedSeatSet.has(place.key) ||
          draft.closedSections.includes(place.section)
          ? 'closed'
          : 'available',
        colorOf(place.section),
      ),
    [closedSeatSet, draft.closedSections, colorOf],
  )
  const describe = useCallback(
    (el: Section) => {
      if (draft.closedSections.includes(el.name)) return `${el.name} · closed`
      const tier = draft.tiers.find((t) => t.key === draft.assignments[el.name])
      return `${el.name} · ${tier ? tier.name || 'unnamed tier' : 'no price yet'} · ${placesIn(el).toLocaleString()} places`
    },
    [draft.closedSections, draft.tiers, draft.assignments],
  )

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
      if (!layoutSummary) return
      await submitEvent(
        { venueId: venue.id, layoutId: layoutSummary.id, draft },
        progress.current,
      )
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
      country,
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
      if (venue && template.data && seatCount > 0) go(1)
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
        <PageHeader size="md" title="Event created" />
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

  const typeSwitch = isAdmin && (
    <fieldset className="flex flex-col gap-2" disabled={locked}>
      <legend className="mb-1.5 text-sm font-medium">Type</legend>
      <Segmented
        label="Type"
        options={[
          { value: 'general', label: 'Event' },
          { value: 'match', label: 'Sports match' },
        ]}
        current={draft.match ? 'match' : 'general'}
        onChange={(type) =>
          patch({
            match:
              type === 'match'
                ? { leagueId: '', homeTeamId: '', awayTeamId: '' }
                : null,
          })
        }
      />
      <p className="text-sm text-muted-foreground">
        Only admins can list matches.
      </p>
    </fieldset>
  )
  const review: [string, string, number][] = venue
    ? [
        ['Venue', `${venue.name}, ${venue.city}`, 0],
        [
          'Seat map',
          [
            template.data?.name,
            draft.closedSections.length > 0 &&
              `closed: ${draft.closedSections.join(', ')}`,
            draft.closedSeats.length > 0 &&
              `${plural(draft.closedSeats.length, 'single seat')} closed`,
          ]
            .filter(Boolean)
            .join(' · '),
          2,
        ],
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
        ['Photo', draft.photo?.name ?? 'None', 1],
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

  const details = { values: draft, errors, disabled: locked, onChange: patch }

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
                (step === 0 && (!venue || !template.data || seatCount === 0))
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
            {failedToLoad(venues) && (
              <LoadError
                query={venues}
                fallback="Venues could not be loaded."
              />
            )}
            <ul aria-label="Venue" className="grid gap-2.5 sm:grid-cols-2">
              {venues.data?.list.map((item) => (
                <QueueItem
                  key={item.id}
                  selected={item.id === venue?.id}
                  onSelect={() => chooseVenue(item.id)}
                  title={item.name}
                  lines={[
                    `${item.city}, ${countryName(item.country)} · ${item.capacity.toLocaleString()} seats`,
                  ]}
                />
              ))}
            </ul>
            {venues.isPending && !venues.isPaused && (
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
            {venue && layouts.isSuccess && layouts.data.length === 0 && (
              <Notice>
                This venue has no seat map yet, so it can't hold events. Ask an
                admin to draw one first.
              </Notice>
            )}
            {[layouts, template]
              .filter(failedToLoad)
              .slice(0, 1)
              .map((query) => (
                <LoadError
                  key="seat-maps"
                  query={query}
                  fallback="This venue’s seat maps could not be loaded."
                />
              ))}
            {venue && layouts.data && layouts.data.length > 0 && (
              <fieldset className="flex flex-col gap-2" disabled={locked}>
                <legend className="mb-1.5 text-sm font-semibold">
                  Seat map
                </legend>
                <ul className="flex flex-wrap gap-2">
                  {layouts.data.map((layout) => (
                    <QueueItem
                      key={layout.id}
                      selected={layout.id === layoutSummary?.id}
                      onSelect={() => chooseLayout(layout.id)}
                      title={layout.name}
                      lines={[`${layout.seat_total.toLocaleString()} places`]}
                    />
                  ))}
                </ul>
                <p className="text-sm text-muted-foreground">
                  Your event gets its own copy of this map. You set prices and
                  close sections on it in step 3.
                </p>
              </fieldset>
            )}
            {template.isPending && layoutSummary && (
              <p role="status" className="text-sm text-muted-foreground">
                Loading seat map…
              </p>
            )}
            {venue && template.data && (
              <LazyVenueMap
                layout={template.data.layout}
                label={`Seat map: ${template.data.name}`}
                look={() => ({ fill: 'var(--sand-raised)' })}
                fitKey={template.data.id}
                className="aspect-[16/10] min-h-[320px]"
              />
            )}
          </>
        )}

        {step === 1 && (
          <>
            <h2 className="font-display text-3xl">What is it, and when?</h2>
            <TitleField {...details} />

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

            <CategoryField
              {...details}
              categories={(categories.data?.list ?? []).filter(
                (category) => isAdmin || !category.admin_only,
              )}
            />
            <AboutFields {...details} />
            <DateFields
              {...details}
              timeZone={venue?.time_zone}
              min={venueNow}
            />
          </>
        )}

        {step === 2 && venue && template.data && (
          <>
            <h2 className="font-display text-3xl">Prices and seats</h2>
            <p className="text-muted-foreground">
              {venue.name}, {template.data.name}:{' '}
              {plural(allSections.length, 'section')}. Give each open section a
              tier; one tier can cover several.
            </p>
            <Segmented
              label="Map tool"
              options={[
                { value: 'price', label: 'Set prices' },
                { value: 'section', label: 'Close sections' },
                { value: 'seat', label: 'Close seats' },
              ]}
              current={tool}
              onChange={setTool}
            />
            <p className="text-sm text-muted-foreground">{TOOL_HINT[tool]}</p>
            <LazyVenueMap
              layout={template.data.layout}
              label={`Seat map: ${template.data.name}`}
              look={look}
              seatColor={seatColor}
              pickSeats={tool === 'seat'}
              onSection={handleMapClick}
              onSeat={locked ? undefined : toggleSeat}
              describe={describe}
              fitKey={template.data.id}
              className="aspect-[16/10] min-h-[360px]"
            />
            <ul
              aria-label="Key"
              className="flex flex-wrap gap-x-4 gap-y-1 text-sm"
            >
              {draft.tiers.map((tier, index) => (
                <li key={tier.key} className="flex items-center gap-1.5">
                  <KeyDot color={tierColor(ranks.get(tier.key) ?? 0)} />
                  {tier.name || `Tier ${index + 1}`}
                </li>
              ))}
              <li className="flex items-center gap-1.5">
                <KeyDot className="border-dashed border-flame bg-card" />
                No price yet
              </li>
              <li className="flex items-center gap-1.5">
                <KeyDot className="bg-sand-raised [background-image:repeating-linear-gradient(45deg,transparent_0_2px,var(--hairline-strong)_2px_4px)]" />
                Closed for this event
              </li>
            </ul>
            <dl className="flex flex-wrap gap-x-8 gap-y-2">
              {[
                ['Tickets for sale', forSale.toLocaleString()],
                ['Sections closed', draft.closedSections.length],
                ['Single seats closed', draft.closedSeats.length],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[13px] text-muted-foreground">{label}</dt>
                  <dd className="tabular font-display text-2xl">{value}</dd>
                </div>
              ))}
            </dl>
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
