import { ImageWithFallback } from '@/components/ImageWithFallback'
import type { Team } from '@/features/catalog/types'
import { initial } from '@/lib/initial'
import { cn } from '@/lib/utils'

// A team's or league's logo on a light disc, because many logos are dark, else its first
// letter. `className` sets the size; the letter follows it
export function TeamBadge({
  team,
  className,
}: {
  team: Pick<Team, 'name' | 'logo'> | null
  className?: string
}) {
  const letter = (
    <span aria-hidden className="text-[46cqw] leading-none">
      {initial(team?.name ?? '')}
    </span>
  )
  return (
    <span
      className={cn(
        '@container grid shrink-0 place-items-center overflow-hidden rounded-full bg-sand font-display text-ink',
        className,
      )}
    >
      {team?.logo ? (
        <ImageWithFallback
          src={team.logo}
          alt=""
          loading="lazy"
          fallback={letter}
          className="size-[66%] object-contain"
        />
      ) : (
        letter
      )}
    </span>
  )
}
