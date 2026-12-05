import { Outlet, ScrollRestoration, useNavigation } from 'react-router-dom'

// A thin bar along the top while a lazy page chunk loads
export function PageLoadBar() {
  return (
    <div
      aria-hidden
      className="nav-progress fixed inset-x-0 top-0 z-[60] h-0.5 origin-left bg-ember"
    />
  )
}

// Wraps both shells: new pages open at the top, Back restores where you were,
// and the bar shows while a lazy page chunk loads.
export function RootLayout() {
  const loading = useNavigation().state === 'loading'
  return (
    <>
      {loading && <PageLoadBar />}
      <ScrollRestoration />
      <Outlet />
    </>
  )
}
