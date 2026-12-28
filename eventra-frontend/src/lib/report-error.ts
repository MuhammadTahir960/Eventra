import { ApiError } from './api-client'
import { SENTRY_DSN } from './config'

async function start(dsn: string) {
  const { captureException, init } = await import('@sentry/browser')
  init({
    dsn,
    // Clicks, addresses and console lines would come along with each report
    integrations: (defaults) =>
      defaults.filter(
        ({ name }) =>
          !['Breadcrumbs', 'Console', 'BrowserSession'].includes(name),
      ),
    enhanceFetchErrorMessages: 'report-only',
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      // Reset and verification links carry their token in the address
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    // A refused request isn't a crash, and the server reports its own errors
    beforeSend: (event, hint) =>
      hint.originalException instanceof ApiError ? null : event,
  })
  return captureException
}

// Starts with the app, so crashes outside a page (a click, a timer) are
// reported too. If it can't load, the app works the same without it.
const capture = SENTRY_DSN ? start(SENTRY_DSN).catch(() => null) : null

export function reportError(error: unknown) {
  void capture?.then((captureException) => captureException?.(error))
}
