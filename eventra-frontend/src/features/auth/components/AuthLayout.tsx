import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/Logo'
import { HelpLine } from '@/components/HelpLine'

// The account pages' doorway: the logo's arch, edged in flame on an ink page.
// --room is the window's spare height. The gaps share it out, so a short window
// doesn't scroll, and past 790px the content sits in the middle of the door.
export function AuthLayout({
  title,
  turn,
  description,
  children,
  footer,
}: {
  title: string
  // The headline's last words, in the serif italic
  turn: string
  description?: string
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <section className="flex min-h-(--app-height) justify-center bg-ink px-1.5 pt-[calc(12px+var(--room)*0.2)] [--room:clamp(0px,var(--app-height)-590px,200px)] sm:px-8">
      <div className="flex w-full max-w-[652px] rounded-t-full bg-flame p-2 pb-0 sm:p-5 sm:pb-0">
        {/* Phone padding leaves the 300px that Cloudflare's check needs at 360px */}
        <div className="flex w-full flex-col justify-center rounded-t-full bg-(--panel) px-4 pt-[calc(24px+var(--room)*0.2)] pb-[calc(12px+var(--room)*0.1)] [--input:rgb(17_17_17/0.5)] sm:px-18">
          <div className="text-center">
            <Link
              to="/"
              aria-label="Eventra home"
              className="mb-[calc(4px+var(--room)*0.12)] inline-flex h-11 items-center px-2"
            >
              <Logo height={28} />
            </Link>
            <h1 className="mx-auto max-w-[8em] font-display text-[2.5rem] leading-none sm:text-[calc(3rem+var(--room)*0.08)]">
              {title} <span className="font-turn">{turn}</span>
            </h1>
            {description && (
              <p className="mx-auto mt-2.5 max-w-[22em] text-balance text-muted-foreground sm:max-w-none">
                {description}
              </p>
            )}
          </div>
          <div className="mt-[calc(16px+var(--room)*0.1)] flex flex-col gap-5">
            {children}
          </div>
          {footer && (
            <p className="mt-[calc(8px+var(--room)*0.08)] text-center text-body text-muted-foreground">
              {footer}
            </p>
          )}
          {/* These pages have no site footer, and someone locked out needs a way to reach us */}
          <HelpLine className="text-center" />
        </div>
      </div>
    </section>
  )
}
