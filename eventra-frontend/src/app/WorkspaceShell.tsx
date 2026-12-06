import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { LazyAccountMenu } from '@/components/LazyAccountMenu'
import { OfflineBanner } from '@/components/OfflineBanner'
import { Logo } from '@/components/Logo'
import { SkipLink } from '@/components/SkipLink'
import { useAuth } from '@/features/auth/auth-store'
import { WORKSPACE_LABEL, WORKSPACE_NAV } from '@/features/auth/role-routes'
import { cn } from '@/lib/utils'

// Back office for organizers and admins: sidebar on desktop, a scrolling tab
// row on phones. Pages inside are already role-guarded by RequireRole.
export function WorkspaceShell() {
  const { user } = useAuth()
  const navRef = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  // On phones the tab row scrolls sideways; keep the current page's tab in view
  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [pathname])
  if (!user || user.role === 'attendee') return null
  const role = user.role
  const nav = WORKSPACE_NAV[role]

  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      <OfflineBanner />

      <div className="flex flex-1 flex-col lg:flex-row">
        <aside className="ink-panel lg:w-60 lg:shrink-0">
          <div className="lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
            <div className="gutter flex h-16 items-center justify-between lg:px-5">
              <Link to="/" aria-label="Eventra home">
                <Logo size={24} inverted />
              </Link>
              <div className="lg:hidden">
                <LazyAccountMenu user={user} />
              </div>
            </div>

            <p className="hidden px-5 pt-2 pb-2 text-[13px] text-muted-foreground lg:block">
              {WORKSPACE_LABEL[role]}
            </p>
            <nav
              ref={navRef}
              aria-label={WORKSPACE_LABEL[role]}
              className="gutter flex gap-1 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:px-3 lg:pb-0"
            >
              {nav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      'flex shrink-0 items-center gap-2.5 rounded-full px-4 py-2.5 text-sm whitespace-nowrap transition-colors',
                      isActive
                        ? 'bg-ink-tint font-semibold text-foreground shadow-[inset_3px_0_0_var(--flame)]'
                        : 'text-foreground hover:bg-muted',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        aria-hidden
                        className={cn(
                          'size-2 rounded-full',
                          isActive ? 'bg-flame' : 'bg-transparent',
                        )}
                      />
                      {item.label}
                    </>
                  )}
                </NavLink>
              ))}
            </nav>

            <div className="mt-auto hidden border-t border-border p-3 lg:block">
              <Link
                to="/"
                className="mb-1 block rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Back to the site
              </Link>
              <LazyAccountMenu user={user} />
            </div>
          </div>
        </aside>

        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 flex-1 outline-none brand"
        >
          <div className="gutter mx-auto max-w-[1440px] py-8 lg:py-10">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
