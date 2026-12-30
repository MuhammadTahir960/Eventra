export const HELP_EMAIL = 'help@eventra.life'

// When every account and ticket is deleted (reset-demo in the backend's
// CELERY_BEAT_SCHEDULE)
export const RESET_TIME = '03:40 UTC'

// The longest text a search sends
export const MAX_TEXT_LENGTH = 100

// Eventra's cut of ticket sales (PLATFORM_FEE_PERCENTAGE in the backend's
// payouts/constants.py) and what's left for the organizer, in percent
export const EVENTRA_FEE_PERCENT = 10
export const ORGANIZER_SHARE_PERCENT = 100 - EVENTRA_FEE_PERCENT

export const MINUTE_MS = 60 * 1000
export const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS

export const DATE_TIME_SHORT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

export const DATE_TIME_LONG: Intl.DateTimeFormatOptions = {
  weekday: 'long',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
}

export const DATE_DAY: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
}

export const WALL_CLOCK_PARTS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}

export const DATE_DAY_MONTH: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
}

export const TIME_OF_DAY: Intl.DateTimeFormatOptions = {
  hour: 'numeric',
  minute: '2-digit',
}

// The height of the strip on top of every page: --demo-banner in index.css
export const DEMO_BANNER_PX = 36

// The space a sticky card keeps above and below itself in the window
export const CARD_GAP_PX = 24
