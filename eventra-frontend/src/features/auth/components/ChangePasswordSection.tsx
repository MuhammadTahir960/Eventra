import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { errorMessage, firstFieldErrors } from '@/lib/api-client'
import { authApi } from '../api'
import { authStore } from '../auth-store'
import { PasswordField } from './PasswordField'

// A row that opens in place; closing it forgets what was typed
export function ChangePasswordSection({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)

  return (
    <section
      aria-labelledby="password-heading"
      className="border-t border-border py-4"
    >
      <div className="flex min-h-11 items-center justify-between gap-6">
        <h2 id="password-heading" className="font-semibold">
          Password
        </h2>
        <Button
          ref={toggle}
          variant="link"
          className="-mr-4 h-11"
          aria-expanded={open}
          aria-label={open ? 'Cancel password change' : 'Change password'}
          onClick={() => {
            setOpen(!open)
            setDone(false)
          }}
        >
          {open ? 'Cancel' : 'Change'}
        </Button>
      </div>
      {open && (
        <ChangePasswordForm
          email={email}
          onDone={() => {
            setOpen(false)
            setDone(true)
            toggle.current?.focus()
          }}
        />
      )}
      {done && (
        <Notice tone="success" className="mt-2">
          Password changed.
        </Notice>
      )}
    </section>
  )
}

function ChangePasswordForm({
  email,
  onDone,
}: {
  email: string
  onDone: () => void
}) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const missing: Record<string, string> = {}
    if (!current) missing.current_password = 'Enter your current password.'
    if (!next) missing.new_password = 'Enter a new password.'
    setErrors(missing)
    setFormError(null)
    if (Object.keys(missing).length > 0) return

    setPending(true)
    try {
      const { access, refresh } = await authApi.changePassword(current, next)
      authStore.setTokens(access, refresh)
      onDone()
    } catch (caught) {
      const fields = firstFieldErrors(caught)
      setErrors(fields)
      if (Object.keys(fields).length === 0)
        setFormError(
          errorMessage(caught, 'Your password could not be changed.'),
        )
      setPending(false)
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-5 pt-2 pb-3"
      noValidate
    >
      {/* Tells password managers which saved login to update */}
      <input
        type="text"
        autoComplete="username"
        value={email}
        readOnly
        hidden
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <PasswordField
          id="current-password"
          label="Current password"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
          error={errors.current_password}
        />
        <PasswordField
          id="new-password"
          label="New password"
          value={next}
          onChange={setNext}
          autoComplete="new-password"
          rules
          error={errors.new_password}
        />
      </div>
      {formError && <Notice tone="error">{formError}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <Button
          type="submit"
          variant="ink"
          size="lg"
          className="w-full sm:w-fit"
          disabled={pending}
        >
          {pending ? 'Changing…' : 'Change password'}
        </Button>
        <Link to="/forgot-password" className="link-block">
          Forgot it? Email me a reset link
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        You’ll stay signed in here. Your other devices will be signed out.
      </p>
    </form>
  )
}
