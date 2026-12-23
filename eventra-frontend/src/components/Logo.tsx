import { LOGO_CHECK, LOGO_LETTERS } from './logo-paths'

// The wordmark: Bricolage letters in the surrounding text colour, the v drawn as
// a flame check. Outlines, so it needs no font.
export function Logo({
  height = 24,
  className,
}: {
  height?: number
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 3166 674"
      height={className ? undefined : height}
      role="img"
      aria-label="Eventra"
      className={className ?? 'shrink-0'}
    >
      <g transform="translate(-43 660)">
        <path fill="currentColor" d={LOGO_LETTERS} />
        <path
          fill="none"
          stroke="var(--flame)"
          strokeWidth="128"
          strokeLinecap="round"
          strokeLinejoin="round"
          d={LOGO_CHECK}
        />
      </g>
    </svg>
  )
}
