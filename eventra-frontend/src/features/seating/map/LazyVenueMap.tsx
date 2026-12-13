import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { cn } from '@/lib/utils'

// Leaflet is big, so the map loads only on the pages that show one
const VenueMap = lazy(() => import('./VenueMap'))

// The seat map, loaded when first shown; until then a block of the map's own
// size (its className) holds its place
export function LazyVenueMap(props: ComponentProps<typeof VenueMap>) {
  return (
    <Suspense
      fallback={
        <LoadingBlock
          label="Loading the seat map"
          className={cn('rounded-2xl', props.className)}
        />
      }
    >
      <VenueMap {...props} />
    </Suspense>
  )
}

// A message about the last click, floating over the top of the map (inside a
// `relative` box), so the map never moves under the pointer
export function MapNotice({
  tone,
  children,
}: {
  tone: 'success' | 'error' | 'warning' | 'info'
  children: ReactNode
}) {
  return (
    <Notice
      tone={tone}
      className="absolute top-3 left-1/2 z-[700] w-max max-w-[min(90%,36rem)] -translate-x-1/2 shadow-(--card-shadow)"
    >
      {children}
    </Notice>
  )
}
