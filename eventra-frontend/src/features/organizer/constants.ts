// Event form rules; they mirror the backend, which still has the final say
export const PRICE_PATTERN = /^\d{1,10}(\.\d{1,2})?$/
// Most tickets one account can buy for an event (the organizer picks)
export const MAX_TICKETS_PER_BUYER = 50
export const DEFAULT_TICKETS_PER_BUYER = 10
// A note to or from an organizer, and an event's description
export const MAX_NOTE_LENGTH = 2000
export const MAX_DESCRIPTION_LENGTH = 5000
export const MAX_LENGTH_DAYS = 14
export const MAX_LEAD_DAYS = 730
// Organizers list at least this long ahead so an admin can review in time
export const ORGANIZER_NOTICE_HOURS = 24

export const EVENT_PHOTO_HINT =
  "A wide picture of the event works best. Without one, the venue's photo is shown."

export const CREATE_STAGE_LABEL = {
  event: 'creating the event',
  tiers: 'adding the ticket tiers',
  seats: 'generating the seats',
} as const

// Backend field names -> this form's field names
export const EVENT_SERVER_FIELD: Record<string, string> = {
  title: 'title',
  description: 'description',
  photo: 'photo',
  max_tickets_per_buyer: 'maxTickets',
  category: 'category',
  start_datetime: 'start',
  end_datetime: 'end',
  home_team: 'home_team',
  away_team: 'away_team',
}

export const CREATE_EVENT_STEPS = [
  'Venue',
  'Details',
  'Ticket tiers',
  'Review and submit',
]

// Fields of the Details step; every other error belongs to Ticket tiers
export const DETAILS_STEP_FIELDS = new Set([
  'title',
  'category',
  'description',
  'photo',
  'maxTickets',
  'start',
  'end',
  'home_team',
  'away_team',
])

// One ticket held up to the lens is read many times a second; it's sent once,
// and again only after it has been out of view this long
export const CAMERA_REPEAT_MS = 3000

// Frames are scaled down before decoding: plenty for a QR code, far less work
export const CAMERA_FRAME_WIDTH = 640

// How often the camera looks for a code: about 8 reads a second
export const CAMERA_SCAN_MS = 120

export const CAMERA_NOT_FOUND =
  'No camera found. Plug one in and try again, or type the code.'

export const CAMERA_BLOCKED =
  'Camera access is blocked. Allow it in the browser’s site settings, or type the code.'

export const CAMERA_BUSY =
  'The camera couldn’t be opened. Another app may be using it, so type the code.'

export const VIEWFINDER_CORNERS = [
  'top-4 left-4 rounded-tl-xl border-t-[5px] border-l-[5px]',
  'top-4 right-4 rounded-tr-xl border-t-[5px] border-r-[5px]',
  'bottom-4 left-4 rounded-bl-xl border-b-[5px] border-l-[5px]',
  'bottom-4 right-4 rounded-br-xl border-b-[5px] border-r-[5px]',
]

// How often the door re-reads the checked-in count, to pick up other doors
export const DOOR_REFRESH_MS = 30_000
