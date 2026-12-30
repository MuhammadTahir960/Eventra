// Backend origin. The API has no /api prefix and shares route names with the
// SPA (/events, /bookings), so it can't be proxied by path: it needs its own
// origin, and the backend must list this app's origin in CORS_ALLOWED_ORIGINS.
export const API_BASE_URL: string = (
  import.meta.env.BACKEND_BASE_URL ?? 'http://localhost:8000'
).replace(/\/+$/, '')

// WebSocket origin derived from the API origin (http -> ws, https -> wss)
export const WS_BASE_URL: string = API_BASE_URL.replace(/^http/, 'ws')

// Cloudflare Turnstile site key (public). Unset locally, Cloudflare's test key
// is used, which always passes; the backend refuses its test secret in production.
export const TURNSTILE_SITE_KEY: string =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000AA'

// The one-click demo: its buttons on the sign-in page and the notice on the
// sign-up page. The backend has its own setting, which decides
export const DEMO_ENABLED: boolean =
  String(import.meta.env.VITE_DEMO_ENABLED).toLowerCase() === 'true'

// Where browser crashes are reported (Sentry).
// Unset, or on the dev server, nothing is reported and the package is never
// downloaded.
export const SENTRY_DSN: string | undefined = import.meta.env.PROD
  ? import.meta.env.VITE_SENTRY_DSN
  : undefined
