import { HugeiconsIcon } from '@hugeicons/react'
import { Search01Icon } from '@hugeicons/core-free-icons'
import type { FormEvent } from 'react'
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
} from 'react-router-dom'
import { LazyAccountMenu } from '@/components/LazyAccountMenu'
import { OfflineBanner } from '@/components/OfflineBanner'
import { Logo } from '@/components/Logo'
import { SkipLink } from '@/components/SkipLink'
import { ButtonLink } from '@/components/ui/button-link'
import { useAuth } from '@/features/auth/auth-store'
import { DEFAULT_FILTERS } from '@/features/events/constants'
import { toSearchParams } from '@/features/events/filters'
import { submittedQuery } from '@/lib/submitted-query'
import { HELP_EMAIL, MAX_TEXT_LENGTH } from '@/lib/constants'
import { cn } from '@/lib/utils'

const YEAR = new Date().getFullYear()

const FOOTER_LINK =
  'inline-flex min-h-11 items-center underline-offset-4 hover:underline'

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-md px-1.5 py-2 text-sm sm:px-2.5 transition-colors hover:text-foreground',
    isActive ? 'font-medium text-foreground' : 'text-muted-foreground',
  )

function HeaderSearch() {
  const navigate = useNavigate()

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const search = submittedQuery(event)
    void navigate({
      pathname: '/events',
      search: toSearchParams({ ...DEFAULT_FILTERS, search }).toString(),
    })
  }

  return (
    <form
      role="search"
      onSubmit={onSubmit}
      className="relative hidden lg:block"
    >
      <label htmlFor="header-search" className="sr-only">
        Search events
      </label>
      <HugeiconsIcon
        icon={Search01Icon}
        size={16}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
      />
      <input
        id="header-search"
        type="search"
        name="q"
        maxLength={MAX_TEXT_LENGTH}
        placeholder="Search events, venues, cities…"
        className="h-9 w-64 rounded-full border border-border bg-card pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring xl:w-72"
      />
    </form>
  )
}

export function AppShell() {
  const { user, status } = useAuth()
  // These pages have their own search box; the profile page needs none
  const { pathname } = useLocation()
  const showSearch = !['/', '/events', '/sports', '/profile'].includes(pathname)
  // The seat map fills the window, so nothing sits below it
  const fullWindow = useMatch('/events/:id/seats')

  return (
    // A page that marks itself data-bare (checkout, while there's something to
    // pay) shows without the header and footer
    <div className="group/shell flex min-h-dvh flex-col">
      <SkipLink />
      <OfflineBanner />

      <header className="group-has-data-arrival/shell:header-arrive group-has-data-bare/shell:hidden sticky top-[env(safe-area-inset-top,0px)] z-30 border-b border-border bg-sand/90 backdrop-blur-md">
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
            {showSearch && <HeaderSearch />}
            <ButtonLink
              variant="ghost"
              size="icon"
              // Phones lack the room signed out, small ones always; Events has the same search
              className={cn(
                'max-[385px]:hidden lg:hidden',
                !user && 'max-sm:hidden',
                !showSearch && 'hidden',
              )}
              aria-label="Search events"
              to="/events?focus=search"
            >
              <HugeiconsIcon icon={Search01Icon} size={18} />
            </ButtonLink>

            {/* Avoid flashing "Sign in" while a saved session is restored */}
            {status === 'restoring' ? (
              <span className="size-10" aria-hidden />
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
        className="min-h-[calc(100dvh-4rem-1px)] flex-1 outline-none"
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
