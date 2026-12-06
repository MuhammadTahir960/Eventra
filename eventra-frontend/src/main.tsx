import { StrictMode, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import sansUrl from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url'
import serifUrl from '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2?url'
import App from './app/App'

// The public site's two fonts start downloading now rather than once the first
// page has rendered its text. The workspace uses its own fonts, so not there.
if (!/^\/(admin|organizer)(\/|$)/.test(window.location.pathname)) {
  for (const href of [sansUrl, serifUrl]) {
    const link = document.createElement('link')
    Object.assign(link, {
      rel: 'preload',
      as: 'font',
      type: 'font/woff2',
      href,
    })
    link.crossOrigin = 'anonymous'
    document.head.append(link)
  }
}

async function start() {
  let devTools: ReactNode = null
  // Dev-only break-ui fixtures, dropped from production builds. src/dev/ is
  // gitignored, so it's globbed rather than imported: builds without it work.
  if (import.meta.env.DEV) {
    const dev = import.meta.glob<{
      installWorstCase?: () => void
      DataToggle?: ComponentType
    }>('./dev/*.{ts,tsx}')
    const loadFixtures = dev['./dev/worst-case.ts']
    const loadToggle = dev['./dev/DataToggle.tsx']
    if (loadFixtures && loadToggle) {
      const [{ installWorstCase }, { DataToggle }] = await Promise.all([
        loadFixtures(),
        loadToggle(),
      ])
      installWorstCase?.()
      if (DataToggle) devTools = <DataToggle />
    }
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
      {devTools}
    </StrictMode>,
  )
}

void start()
