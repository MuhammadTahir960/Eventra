import { useEffect } from 'react'
import { useRouteError } from 'react-router-dom'
import { Logo } from '@/components/Logo'
import { Button, buttonVariants } from '@/components/ui/button'
import { HelpLine } from '@/components/HelpLine'
import { reportError } from '@/lib/report-error'
import { usePageTitle } from '@/lib/use-page-title'
import { cn } from '@/lib/utils'
import { SeatMessage } from '@/components/SeatMessage'

// After a deploy, an open tab still asks for the old page chunks, which no
// longer exist. Browsers word that failure differently.
function isStaleChunk(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
    message,
  )
}

// Replaces React Router's developer error screen. It renders outside the
// shells (one of them may be what crashed), so it brings its own chrome.
export function RouteError() {
  const error = useRouteError()
  const stale = isStaleChunk(error)
  usePageTitle(stale ? 'Eventra has been updated' : 'Something went wrong')
  useEffect(() => {
    if (!stale) reportError(error)
  }, [error, stale])

  return (
    <div className="flex min-h-(--app-height) flex-col">
      <header className="gutter mx-auto flex h-16 w-full max-w-[1264px] items-center">
        <a href="/" aria-label="Eventra home" className="py-3">
          <Logo height={22} />
        </a>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        <SeatMessage
          sign="!"
          title={stale ? 'Eventra has' : 'Something'}
          turn={stale ? 'been updated.' : 'went wrong.'}
          body={
            stale
              ? 'Reload the page to get the latest version. Nothing you saved is lost.'
              : 'It’s our fault, not yours. Reload the page to try again.'
          }
          actions={
            <>
              <Button size="lg" onClick={() => window.location.reload()}>
                Reload the page
              </Button>
              {/* A full page load, not a router link: the router may be what failed */}
              <a
                href="/"
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'lg' }),
                )}
              >
                Go to the home page
              </a>
            </>
          }
        >
          <HelpLine question="Still not working?" className="mt-3" />
        </SeatMessage>
      </main>
    </div>
  )
}
