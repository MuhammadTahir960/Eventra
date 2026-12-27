import { Link, NavLink, Outlet, useMatch } from 'react-router-dom'
import { LazyAccountMenu } from '@/components/LazyAccountMenu'
import { OfflineBanner } from '@/components/OfflineBanner'
import { Logo } from '@/components/Logo'
import { SkipLink } from '@/components/SkipLink'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { useAuth } from '@/features/auth/auth-store'
import { retryRestore } from '@/features/auth/session'
import { HELP_EMAIL } from '@/lib/constants'
import { cn } from '@/lib/utils'

const YEAR = new Date().getFullYear()

const FOOTER_LINK =
  'inline-flex min-h-11 items-center underline-offset-4 hover:underline'

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-md px-1.5 py-2 text-sm sm:px-2.5 transition-colors hover:text-foreground',
    isActive ? 'font-medium text-foreground' : 'text-muted-foreground',
  )

export function AppShell() {
  const { user, status } = useAuth()
  // The seat map fills the window, so nothing sits below it
  const fullWindow = useMatch('/events/:id/seats')

  return (
    // A page that marks itself data-bare (checkout, while there's something to
    // pay) shows without the header and footer
    <div className="group/shell flex min-h-(--app-height) flex-col">
      <SkipLink />
      <OfflineBanner />

      <header className="group-has-data-arrival/shell:header-arrive group-has-data-bare/shell:hidden sticky top-[calc(env(safe-area-inset-top,0px)+var(--demo-banner))] z-30 border-b border-border bg-sand/90 backdrop-blur-md">
        <div className="gutter mx-auto flex h-16 max-w-[1264px] items-center gap-2 sm:gap-6">
          <Link to="/" aria-label="Eventra home" className="mr-1 shrink-0 py-3">
            <Logo height={22} />
          </Link>

          <nav aria-label="Main" className="flex items-center">
            <NavLink to="/events" end className={navLinkClass}>
              Events
            </NavLink>
            <NavLink
              to="/sports"
              className={(state) =>
                cn(navLinkClass(state), 'max-[359px]:hidden')
              }
            >
              Sports
            </NavLink>
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {/* Avoid flashing "Sign in" while a saved session is restored */}
            {status === 'restoring' ? (
              <span className="size-10" aria-hidden />
            ) : status === 'unreachable' ? (
              <Button variant="ghost" onClick={() => void retryRestore()}>
                Reconnect
              </Button>
            ) : user ? (
              <LazyAccountMenu user={user} />
            ) : (
              <>
                <ButtonLink
                  variant="ghost"
                  className="hidden lg:inline-flex"
                  to="/#organizers"
                >
                  Start organizing
                </ButtonLink>
                <ButtonLink
                  variant="ghost"
                  className="hidden sm:inline-flex"
                  to="/login"
                >
                  Sign in
                </ButtonLink>
                <ButtonLink variant="ink" to="/login" className="sm:hidden">
                  Sign in
                </ButtonLink>
                <ButtonLink
                  variant="ink"
                  className="hidden sm:inline-flex"
                  to="/register"
                >
                  Create account
                </ButtonLink>
              </>
            )}
          </div>
        </div>
      </header>

      {/* tabIndex lets the skip link move focus here */}
      <main
        id="main"
        tabIndex={-1}
        className="min-h-[calc(var(--app-height)-4rem-1px)] flex-1 outline-none"
      >
        <Outlet />
      </main>

      {!fullWindow && (
        <footer className="ink-panel mt-24 group-has-data-bare/shell:hidden group-has-data-no-footer/shell:hidden">
          <div className="gutter mx-auto flex max-w-[1264px] flex-col gap-9 pt-12 pb-7">
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
              <div>
                <Logo height={36} />
                <p className="mt-3 text-muted-foreground">
                  See it listed. Know someone checked.
                </p>
              </div>
              <nav aria-label="Footer" className="flex flex-wrap gap-x-7">
                <Link to="/events" className={FOOTER_LINK}>
                  Browse events
                </Link>
                <Link to="/sports" className={FOOTER_LINK}>
                  Sports
                </Link>
                <Link to="/bookings" className={FOOTER_LINK}>
                  My tickets
                </Link>
                {!user && (
                  <Link to="/#organizers" className={FOOTER_LINK}>
                    Start organizing
                  </Link>
                )}
                <Link to="/#questions" className={FOOTER_LINK}>
                  Questions
                </Link>
                <a href={`mailto:${HELP_EMAIL}`} className={FOOTER_LINK}>
                  {HELP_EMAIL}
                </a>
              </nav>
            </div>
            <div className="flex flex-wrap justify-between gap-x-8 gap-y-2 border-t border-border pt-5 text-sm text-muted-foreground">
              <span>© {YEAR} Eventra</span>
              <span>All times are the venue’s local time.</span>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
}
