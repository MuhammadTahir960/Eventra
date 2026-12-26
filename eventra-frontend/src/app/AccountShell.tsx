import { Outlet } from 'react-router-dom'
import { OfflineBanner } from '@/components/OfflineBanner'

// The account pages: no header or footer, so nothing pulls people off the
// form. AuthLayout's logo is the way back to the site
export function AccountShell() {
  return (
    <>
      <OfflineBanner />
      <main id="main" className="min-h-(--app-height)">
        <Outlet />
      </main>
    </>
  )
}
