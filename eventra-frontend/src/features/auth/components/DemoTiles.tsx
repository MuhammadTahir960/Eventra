import { useState } from 'react'
import { Notice } from '@/components/Notice'
import { errorMessage } from '@/lib/api-client'
import { ROLE_LABEL, type Role } from '../auth-store'
import { startDemo } from '../session'
import { Turnstile } from './Turnstile'

const DEMOS: { role: Role; description: string }[] = [
  { role: 'attendee', description: 'Pick seats and hold tickets' },
  { role: 'organizer', description: 'Run events and see sales' },
  { role: 'admin', description: 'Approve events, send payouts' },
]

export function DemoTiles() {
  const [role, setRole] = useState<Role | null>(null)
  const [checks, setChecks] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start(captchaToken: string | null) {
    if (!role || !captchaToken) return
    setPending(true)
    try {
      // On success the store updates and the sign-in page moves on
      await startDemo(role, captchaToken)
    } catch (caught) {
      setError(errorMessage(caught))
      setRole(null)
      setPending(false)
    }
  }

  return (
    <section
      aria-labelledby="demo-heading"
      className="flex flex-col gap-4 pt-1"
    >
      <h2
        id="demo-heading"
        className="flex items-center gap-3.5 text-center text-sm font-semibold before:flex-1 before:border-t before:border-border after:flex-1 after:border-t after:border-border"
      >
        Or look around without an account
      </h2>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid gap-2.5 sm:grid-cols-3">
        {DEMOS.map((demo) => (
          <button
            key={demo.role}
            type="button"
            disabled={pending}
            aria-pressed={role === demo.role}
            onClick={() => {
              setError(null)
              setRole(demo.role)
              // Each check works once
              setChecks((count) => count + 1)
            }}
            className="group rounded-2xl border border-hairline-strong px-3.5 py-3 text-left transition-colors hover:border-ink hover:bg-ink hover:text-sand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:not-aria-pressed:opacity-50 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-sand"
          >
            <span className="block font-display text-lg leading-tight">
              {ROLE_LABEL[demo.role]}
            </span>
            <span className="mt-0.5 block text-caption leading-snug text-muted-foreground group-hover:text-ink-muted group-aria-pressed:text-ink-muted">
              {demo.description}
            </span>
          </button>
        ))}
      </div>
      {role && (
        <div role="status">
          {pending ? (
            <p className="text-center text-sm text-muted-foreground">
              Getting your demo ready…
            </p>
          ) : (
            <Turnstile
              onToken={(token) => void start(token)}
              onError={() => {
                setError(
                  'The security check didn’t load. If you use an ad blocker, turn it off for this page, then try again.',
                )
                setRole(null)
              }}
              resetKey={checks}
            />
          )}
        </div>
      )}
    </section>
  )
}
