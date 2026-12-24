import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/utils'

const PITCH = 36
const SEAT = 27
const COLUMNS = 31
const ROWS = 11
const MIDDLE = 15
const BEND = 40
const WIDTH = COLUMNS * PITCH - (PITCH - SEAT)
const HEIGHT = ROWS * PITCH + BEND
const BLANK = '.'.repeat(COLUMNS)

// "#" is a lit seat, "o" a flame one; every other seat stays dim
const SIGNS = {
  '404': [
    '.........#....###......#.......',
    '........##...#...#....##.......',
    '.......#.#...#...#...#.#.......',
    '......#..#...#.o.#..#..#.......',
    '......#####..#...#..#####......',
    '.........#...#...#.....#.......',
    '.........#....###......#.......',
  ],
  '!': [
    '..............###..............',
    '..............###..............',
    '..............###..............',
    '..............###..............',
    '...............#...............',
    '...............................',
    '..............ooo..............',
  ],
}

function seatsOf(sign: keyof typeof SIGNS) {
  return [BLANK, BLANK, ...SIGNS[sign], BLANK, BLANK].flatMap((line, row) =>
    [...line].map((mark, column) => ({
      key: `${row}-${column}`,
      mark,
      x: column * PITCH,
      // The rows curve like the seats in front of a stage
      y: row * PITCH + BEND * (1 - ((column - MIDDLE) / MIDDLE) ** 2),
      // They fill from the middle out, and the sign lights up after them
      delay:
        Math.abs(column - MIDDLE) * 28 + row * 30 + (mark === '.' ? 0 : 500),
      // On the error page a few seats got knocked
      tilt:
        sign === '!' && mark === '.' && (column * 7 + row * 13) % 17 === 0
          ? ((column * 31 + row * 17) % 50) - 25
          : 0,
    })),
  )
}

// "Page not found" and "Something went wrong": a block of seats spells out what
// happened. RouteError uses it, so nothing here may need the router or data.
export function SeatMessage({
  sign,
  title,
  turn,
  body,
  actions,
  children,
}: {
  sign: keyof typeof SIGNS
  title: string
  // The headline's last words, in the serif italic
  turn: string
  body: string
  actions: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="gutter flex flex-1 flex-col items-center pt-10 pb-6 text-center sm:pt-6">
      {/* The width follows the window's height too, so the buttons stay in view */}
      <div
        className={cn(
          'w-full',
          sign === '!'
            ? 'max-w-[min(1200px,108dvh)] rounded-3xl bg-ink p-4 text-sand sm:rounded-[32px] sm:p-[3%]'
            : 'max-w-[min(1200px,122dvh)]',
        )}
      >
        {/* Phones show the middle 21 columns, so the seats stay big enough */}
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="xMidYMid slice"
          aria-hidden
          className="aspect-[747/436] w-full sm:aspect-[1107/436] [&_rect]:origin-center [&_rect]:[transform-box:fill-box]"
        >
          {seatsOf(sign).map(({ key, mark, x, y, delay, tilt }) => (
            <rect
              key={key}
              x={x}
              y={y}
              width={SEAT}
              height={SEAT}
              rx={8}
              className={cn(
                mark === '.' &&
                  'fill-current/12 motion-safe:seat-in hover:fill-current/25',
                mark === '#' && 'fill-current motion-safe:seat-in',
                mark === 'o' && 'fill-flame motion-safe:seat-hop',
              )}
              style={
                {
                  '--at': `${delay}ms`,
                  rotate: tilt ? `${tilt}deg` : undefined,
                } as CSSProperties
              }
            />
          ))}
        </svg>
      </div>
      <h1 className="mt-8 font-display text-[2.75rem] leading-none sm:text-[4rem]">
        {title} <span className="font-turn">{turn}</span>
      </h1>
      <p className="mt-3.5 max-w-[46ch] text-[17px] text-balance text-muted-foreground">
        {body}
      </p>
      <div className="mt-6 flex w-full flex-col justify-center gap-3 sm:flex-row">
        {actions}
      </div>
      {children}
    </div>
  )
}
