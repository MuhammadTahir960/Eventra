import { apiFetch, ApiError } from '@/lib/api-client'
import { seatOfKey } from '@/features/seating/map/core'
import type { Country } from '@/features/catalog/types'
import type { EventItem, TicketTier } from '@/features/events/types'
import { DAY_MS, HOUR_MS } from '@/lib/constants'
import { photoError } from '@/lib/photo'
import { MAX_TIERS } from '@/lib/tier-colors'
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_LEAD_DAYS,
  MAX_LENGTH_DAYS,
  MAX_TICKETS_PER_BUYER,
  PRICE_PATTERN,
} from './constants'

// ---------- the form's data ----------

export interface TierDraft {
  // Local id, only used to link sections to tiers before the backend has ids
  key: string
  name: string
  // Kept as text while typing; validated and sent as a decimal string
  price: string
}

export interface EventDraft {
  categoryId: string
  title: string
  description: string
  photo?: File | null
  // <input type="datetime-local"> values, e.g. "2026-11-01T18:30"
  start: string
  end: string
  tiers: TierDraft[]
  // Text while typing, like prices
  maxTickets: string
  // section name -> tier key
  assignments: Record<string, string>
  // Sections of the chosen layout turned off for this event (no seats made)
  closedSections: string[]
  // Single seats turned off, by seat key (features/seating/map/core seatKey)
  closedSeats: string[]
  // Set for a sports match (admins only: the backend refuses organizers)
  match?: MatchDraft | null
  // Admins only. Empty: no payout, Eventra keeps the ticket money
  payeePartnerId?: string
}

export interface MatchDraft {
  // Optional: a friendly or a cup tie may have no league
  leagueId: string
  homeTeamId: string
  awayTeamId: string
}

export type DraftErrors = Record<string, string>

let tierCounter = 0
export function newTierKey(): string {
  tierCounter += 1
  return `tier-${tierCounter}`
}

// ---------- validation (mirrors the backend; the server still has the final say) ----------

// The backend's validate_display_name, used for event titles and tier names
const DISPLAY_NAME_CHARS =
  /^[\p{L}\p{M}\p{N} &'\u2019\-\u2013:,.!?()/+#%\u200c\u200d]+$/u
const DISPLAY_NAME_ERROR =
  "Use letters, numbers, spaces and basic punctuation only: & ' - : , . ! ? ( ) / + # %"
export function isDisplayName(value: string): boolean {
  return (
    /[\p{L}\p{N}]/u.test(value) &&
    DISPLAY_NAME_CHARS.test(value) &&
    !/([^\p{L}\p{N}_\s])\1/u.test(value)
  )
}

export type EventDetails = Pick<
  EventDraft,
  | 'title'
  | 'description'
  | 'photo'
  | 'categoryId'
  | 'start'
  | 'end'
  | 'maxTickets'
>

// The event's own fields, shared by the create and edit forms
export function validateDetails(
  values: EventDetails,
  now: Date,
  noticeHours: number,
): DraftErrors {
  const errors: DraftErrors = {}

  const title = values.title.trim()
  if (!title) errors.title = 'Enter a title.'
  else if (title.length > 100) errors.title = 'Use 100 characters or fewer.'
  else if (!isDisplayName(title)) errors.title = DISPLAY_NAME_ERROR

  if (!values.categoryId) errors.category = 'Choose a category.'

  const description = values.description.trim()
  if (!description) errors.description = 'Describe the event.'
  else if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `Use ${MAX_DESCRIPTION_LENGTH} characters or fewer.`
  }

  const tooBig = photoError(values.photo)
  if (tooBig) errors.photo = tooBig

  const start = values.start ? new Date(values.start) : null
  const end = values.end ? new Date(values.end) : null
  if (!start || Number.isNaN(start.getTime()))
    errors.start = 'Choose a start time.'
  else if (start <= now) errors.start = 'The start time must be in the future.'
  else if (start.getTime() < now.getTime() + noticeHours * HOUR_MS)
    errors.start = `The event must start at least ${noticeHours} hours from now, so it can be reviewed in time.`
  else if (start.getTime() > now.getTime() + MAX_LEAD_DAYS * DAY_MS)
    errors.start = 'An event can start at most 2 years from now.'
  if (!end || Number.isNaN(end.getTime())) errors.end = 'Choose an end time.'
  else if (start && !Number.isNaN(start.getTime()) && end <= start) {
    errors.end = 'The end time must be after the start.'
  } else if (
    start &&
    end.getTime() - start.getTime() > MAX_LENGTH_DAYS * DAY_MS
  ) {
    errors.end = `An event can last at most ${MAX_LENGTH_DAYS} days.`
  }

  const maxTickets = Number(values.maxTickets)
  if (
    !Number.isInteger(maxTickets) ||
    maxTickets < 1 ||
    maxTickets > MAX_TICKETS_PER_BUYER
  )
    errors.maxTickets = `Enter a whole number from 1 to ${MAX_TICKETS_PER_BUYER}.`

  return errors
}

type PriceLimits = Pick<Country, 'currency' | 'min_price' | 'max_price'>

// What's wrong with a typed ticket price, shared by the create and edit forms
export function priceError(
  typed: string,
  limits: PriceLimits | undefined,
): string | undefined {
  if (!PRICE_PATTERN.test(typed.trim()))
    return 'Enter a price, like 25 or 25.50.'
  const price = Number(typed)
  if (!limits || price === 0) return
  const lowest = Number(limits.min_price)
  const highest = Number(limits.max_price)
  if (price < lowest || price > highest)
    return `Enter 0 for free, or from ${lowest.toLocaleString('en-US')} to ${highest.toLocaleString('en-US')} ${limits.currency.toUpperCase()}.`
}

// `limits`: the venue's currency and its paid price range (from /countries/).
// `noticeHours`: organizers need 24h so an admin can review the event in time
export function validateDraft(
  draft: EventDraft,
  venueSections: string[],
  // Undefined while /countries/ loads: the server still checks the price
  limits: PriceLimits | undefined,
  now: Date = new Date(),
  noticeHours = 0,
): DraftErrors {
  const errors = validateDetails(draft, now, noticeHours)

  if (draft.match) {
    if (!draft.match.homeTeamId) errors.home_team = 'Choose the home team.'
    if (!draft.match.awayTeamId) errors.away_team = 'Choose the away team.'
    else if (draft.match.awayTeamId === draft.match.homeTeamId) {
      errors.away_team = 'Pick two different teams.'
    }
  }

  if (draft.tiers.length === 0) errors.tiers = 'Add at least one ticket tier.'

  const seenNames = new Set<string>()
  for (const tier of draft.tiers) {
    const name = tier.name.trim()
    if (!name) errors[`tier-${tier.key}-name`] = 'Name this tier.'
    else if (name.length > 100) {
      errors[`tier-${tier.key}-name`] = 'Use 100 characters or fewer.'
    } else if (!isDisplayName(name)) {
      errors[`tier-${tier.key}-name`] = DISPLAY_NAME_ERROR
    } else if (seenNames.has(name.toLowerCase())) {
      errors[`tier-${tier.key}-name`] = 'Tier names must be different.'
    }
    seenNames.add(name.toLowerCase())

    const badPrice = priceError(tier.price, limits)
    if (badPrice) errors[`tier-${tier.key}-price`] = badPrice
  }

  if (venueSections.length === 0)
    errors.sections = 'Leave at least one section open.'
  // Seat generation needs every open section priced, and an unused tier is a mistake
  const tierKeys = new Set(draft.tiers.map((tier) => tier.key))
  const unassigned = venueSections.filter(
    (section) => !tierKeys.has(draft.assignments[section]),
  )
  if (unassigned.length > 0) {
    errors.sections = `Assign a tier to every section. Missing: ${unassigned.join(', ')}.`
  }
  for (const tier of draft.tiers) {
    const used = venueSections.some(
      (section) => draft.assignments[section] === tier.key,
    )
    if (!used && !errors[`tier-${tier.key}-name`]) {
      errors[`tier-${tier.key}-name`] =
        'No section uses this tier. Assign one or remove it.'
    }
  }

  return errors
}

// If sections are named like classes (VIP, Business, Economy), offer one tier
// per section name. Skipped for numbered or very large venues.
export function suggestTiersFromSections(sections: string[]): {
  tiers: TierDraft[]
  assignments: Record<string, string>
} | null {
  const usable =
    sections.length >= 2 &&
    sections.length <= MAX_TIERS &&
    sections.every((name) => !/^\d+$/.test(name))
  if (!usable) return null

  const tiers = sections.map((name) => ({ key: newTierKey(), name, price: '' }))
  const assignments: Record<string, string> = {}
  tiers.forEach((tier) => {
    assignments[tier.name] = tier.key
  })
  return { tiers, assignments }
}

// ---------- submitting: three dependent steps, resumable ----------

export interface CreateProgress {
  eventId?: string
  eventStatus?: EventItem['status']
  // tier key -> backend tier id
  tierIds: Record<string, string>
  seatsCreated: boolean
}

export const emptyProgress = (): CreateProgress => ({
  tierIds: {},
  seatsCreated: false,
})

export type CreateStep = 'event' | 'tiers' | 'seats'

// Says which step failed, so the page can explain and the retry resumes there
export class CreateEventError extends Error {
  step: CreateStep
  cause: unknown

  constructor(step: CreateStep, cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Something went wrong.')
    this.name = 'CreateEventError'
    this.step = step
    this.cause = cause
  }
}

export interface SubmitInput {
  venueId: string
  // The venue layout the event copies
  layoutId: string
  draft: EventDraft
}

// Creates the event, its tiers, then its seats (which record each section's
// tier and what's closed), in the order the backend requires. It can't do
// this atomically, so `progress` records each finished step and is updated in
// place; calling this again after a failure continues from where it stopped
// instead of creating duplicates.
export async function submitEvent(
  { venueId, layoutId, draft }: SubmitInput,
  progress: CreateProgress,
): Promise<CreateProgress> {
  let step: CreateStep = 'event'
  try {
    if (!progress.eventId) {
      const created = await apiFetch<EventItem>('/events/', {
        method: 'POST',
        body: {
          venue: venueId,
          layout: layoutId,
          category: draft.categoryId,
          title: draft.title.trim(),
          description: draft.description.trim(),
          ...(draft.photo ? { photo: draft.photo } : {}),
          ...(draft.match
            ? {
                event_type: 'sports_match',
                league: draft.match.leagueId || null,
                home_team: draft.match.homeTeamId,
                away_team: draft.match.awayTeamId,
              }
            : { event_type: 'general' }),
          ...(draft.payeePartnerId
            ? { payee_partner: draft.payeePartnerId }
            : {}),
          max_tickets_per_buyer: Number(draft.maxTickets),
          // wall-clock time at the venue; the server reads it in the venue's zone
          start_datetime: draft.start,
          end_datetime: draft.end,
        },
      })
      progress.eventId = created.id
      progress.eventStatus = created.status
    }
    const eventId = progress.eventId

    step = 'tiers'
    for (const tier of draft.tiers) {
      if (progress.tierIds[tier.key]) continue
      const created = await apiFetch<TicketTier>(
        `/events/${eventId}/ticket-tiers/`,
        {
          method: 'POST',
          body: {
            name: tier.name.trim(),
            price: Number(tier.price).toFixed(2),
          },
        },
      )
      progress.tierIds[tier.key] = created.id
    }

    step = 'seats'
    if (!progress.seatsCreated) {
      try {
        // Each open section's tier, and what the organizer turned off: the
        // seats are the one record of all three
        await apiFetch(`/events/${eventId}/seats/`, {
          method: 'POST',
          body: {
            section_tiers: Object.fromEntries(
              Object.entries(draft.assignments).map(([section, tierKey]) => [
                section,
                progress.tierIds[tierKey],
              ]),
            ),
            closed_sections: draft.closedSections,
            closed_seats: draft.closedSeats.map((key) => {
              const { section, row, n } = seatOfKey(key)
              return { section, row_label: row, seat_number: n }
            }),
          },
        })
      } catch (error) {
        // A 409 means a previous attempt already generated them
        if (!(error instanceof ApiError && error.status === 409)) throw error
      }
      progress.seatsCreated = true
    }

    return progress
  } catch (error) {
    throw new CreateEventError(step, error)
  }
}
