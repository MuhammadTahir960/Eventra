import { ImageWithFallback } from '@/components/ImageWithFallback'
import { CategoryIcon } from '@/features/catalog/CategoryIcon'
import { initial } from '@/lib/initial'
import { cn } from '@/lib/utils'
import { eventPhoto } from '../photo'
import type { EventItem } from '../types'
import { TeamBadge } from './TeamBadge'

// Covers for events without a photo. Picked by id, so an event keeps its own
// and a page of one category still varies
const COVERS = [
  'bg-ink text-flame',
  'bg-flame text-ink',
  // Not bg-muted: a list row flips that to ink under the pointer
  'bg-(--sand-raised) text-flame-text',
]

// An event's picture, in order: its own photo, the two team logos for a match,
// the venue's photo, its category's icon, or the title's initial.
export function EventMedia({
  event,
  className,
  eager = false,
}: {
  event: EventItem
  className?: string
  eager?: boolean
}) {
  const { home_team: home, away_team: away } = event
  const base = cn('relative overflow-hidden rounded-3xl', className)

  // The large pictures are the eager ones; lists and cards take the small copy
  const src = eventPhoto(event, !eager)

  // The marks size themselves to the cover (cqw), from a list row to a banner
  const plain = (
    <div
      className={cn(
        base,
        '@container grid place-items-center',
        COVERS[event.id.charCodeAt(event.id.length - 1) % COVERS.length],
      )}
    >
      {event.event_type === 'sports_match' && home && away ? (
        <div className="flex items-center gap-[4cqw]">
          <TeamBadge team={home} className="size-[clamp(2.25rem,26cqw,6rem)]" />
          <span
            aria-hidden
            className="font-display text-[clamp(0.875rem,6cqw,1.5rem)]"
          >
            v
          </span>
          <TeamBadge team={away} className="size-[clamp(2.25rem,26cqw,6rem)]" />
        </div>
      ) : event.category ? (
        <CategoryIcon
          icon={event.category.icon}
          className="size-[clamp(2.25rem,20cqw,5.5rem)]"
        />
      ) : (
        <span
          aria-hidden
          className="font-display text-[clamp(2.5rem,24cqw,7.5rem)] leading-none"
        >
          {initial(event.title)}.
        </span>
      )}
    </div>
  )

  if (!src) return plain

  return (
    <ImageWithFallback
      src={src}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      // A missing upload falls back to the logos or the icon, not a broken icon
      fallback={plain}
      className={cn(base, 'bg-muted object-cover')}
    />
  )
}
