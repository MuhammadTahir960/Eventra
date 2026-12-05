import { lazy, Suspense } from 'react'
import type { SessionUser } from '@/features/auth/auth-store'

// The menu (Base UI Menu + Floating UI) loads only for signed-in people, so
// visitors don't download it with the first page
const AccountMenu = lazy(() =>
  import('./AccountMenu').then((module) => ({ default: module.AccountMenu })),
)

export function LazyAccountMenu({ user }: { user: SessionUser }) {
  return (
    <Suspense fallback={<span className="size-10" aria-hidden />}>
      <AccountMenu user={user} />
    </Suspense>
  )
}
