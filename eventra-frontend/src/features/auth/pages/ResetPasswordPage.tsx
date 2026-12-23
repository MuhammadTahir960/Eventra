import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { ApiError, errorMessage, firstFieldErrors } from '@/lib/api-client'
import { isLongEnough, TOO_SHORT } from '../account-fields'
import { authApi } from '../api'
import { AuthLayout } from '../components/AuthLayout'
import { PasswordField } from '../components/PasswordField'
import { authStore } from '../auth-store'
import { usePageTitle } from '@/lib/use-page-title'

// Step 2 of a reset: the emailed link opens this page with ?token=...
export function ResetPasswordPage() {
  usePageTitle('Choose a new password')
  const [params] = useSearchParams()
  const token = params.get('token')

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>(
    {},
  )
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [badLink, setBadLink] = useState(!token)

  // Each failed try sets a new object, so the same mistake twice refocuses too
  useEffect(() => {
    if (errors.password) document.getElementById('reset-password')?.focus()
    else if (errors.confirm) document.getElementById('reset-confirm')?.focus()
  }, [errors])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError(null)
    setErrors({})

    if (!isLongEnough(password)) {
      setErrors({ password: TOO_SHORT })
      return
    }
    if (password !== confirm) {
      setErrors({ confirm: 'The passwords do not match.' })
      return
    }

    setPending(true)
    try {
      await authApi.confirmPasswordReset(token ?? '', password)
      // The backend signs the account out everywhere after a reset
      authStore.clear()
      setDone(true)
    } catch (caught) {
      const strength = firstFieldErrors(caught).new_password
      if (strength) {
        // Strength rules (too common, all numeric, ...)
        setErrors({ password: strength })
      } else if (caught instanceof ApiError && caught.status === 400) {
        setBadLink(true)
      } else {
        // Rate limited, offline or a server error: the link is still good
        setFormError(errorMessage(caught))
      }
    } finally {
      setPending(false)
    }
  }

  if (badLink) {
    return (
      <AuthLayout title="Reset your" turn="password.">
        <Notice tone="error">
          This link is incomplete, has expired or was already used. Request a
          new one.
        </Notice>
        <ButtonLink
          variant="primary"
          size="lg"
          className="w-full"
          to="/forgot-password"
        >
          Request a reset link
        </ButtonLink>
      </AuthLayout>
    )
  }

  if (done) {
    return (
      <AuthLayout title="Password" turn="updated.">
        <Notice tone="success">Sign in with your new password.</Notice>
        <ButtonLink variant="primary" size="lg" className="w-full" to="/login">
          Sign in
        </ButtonLink>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Choose a new" turn="password.">
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <PasswordField
          id="reset-password"
          label="New password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          rules
          error={errors.password}
        />
        <PasswordField
          id="reset-confirm"
          label="Confirm new password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          error={errors.confirm}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          disabled={pending}
        >
          {pending ? 'Saving…' : 'Save new password'}
        </Button>
      </form>
    </AuthLayout>
  )
}
