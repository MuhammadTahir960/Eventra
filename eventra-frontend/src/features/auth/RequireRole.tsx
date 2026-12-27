import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { LoadError } from '@/components/LoadError'
import { SeatMessage } from '@/components/SeatMessage'
import { ButtonLink } from '@/components/ui/button-link'
import { useAuth, type Role } from './auth-store'
import { ROLE_HOME } from './role-routes'
import { retryRestore } from './session'

// Route guard. This is a UX convenience only: every API call is still
// authorised by the server, so a forged client state gains nothing.
export function RequireRole({ roles }: { roles: Role[] }) {
  const { user, status } = useAuth()
  const location = useLocation()

  // Reload in progress: wait for the saved session to be re-checked instead
  // of bouncing a signed-in user to the login page
  if (status === 'restoring') {
    return (
      <p role="status" className="p-8 text-center text-muted-foreground">
        Loading…
      </p>
    )
  }

  if (status === 'unreachable') {
    return (
      <div className="gutter mx-auto w-full max-w-xl pt-16">
        <LoadError
          query={{ error: null, isPaused: false, refetch: retryRestore }}
          fallback="Eventra can’t be reached right now."
        />
      </div>
    )
  }

  // Not signed in: send to login and remember where they were headed
  if (!user) {
    const from = location.pathname + location.search
    return <Navigate to="/login" replace state={{ from }} />
  }

  // Signed in with the wrong role: explain instead of silently redirecting
  if (!roles.includes(user.role)) {
    return (
      <div role="alert" className="flex min-h-[70dvh] flex-col">
        <SeatMessage
          sign="!"
          title="Not your"
          turn="section."
          body="Your account type can’t open this page."
          actions={
            <ButtonLink size="lg" to={ROLE_HOME[user.role]}>
              Go to your home page
            </ButtonLink>
          }
        />
      </div>
    )
  }

  return <Outlet />
}
