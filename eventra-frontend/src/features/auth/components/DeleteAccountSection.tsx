import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import {
  ApiError,
  apiFetch,
  errorMessage,
  firstFieldErrors,
} from '@/lib/api-client'
import { authStore } from '../auth-store'

// Wipes the user's personal details; payment records stay. The server refuses
// (409, with reasons) while tickets, events or money are still in flight.
export function DeleteAccountSection() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [passwordError, setPasswordError] = useState<string>()
  const [blocked, setBlocked] = useState<string[]>([])
  const [error, setError] = useState<string>()

  function clearMessages() {
    setPasswordError(undefined)
    setBlocked([])
    setError(undefined)
  }

  async function confirm() {
    clearMessages()
    if (!password) {
      setPasswordError('Enter your password.')
      return
    }
    setPending(true)
    try {
      await apiFetch('/auth/me/deletion/', {
        method: 'POST',
        body: { password },
      })
      // The server has already signed this account out everywhere
      authStore.clear()
      toast.success('Your account has been deleted')
      // Signing out makes this page's guard head for /login; going home on the
      // next tick overrides it (navigating first loses the race to the guard)
      setTimeout(() => void navigate('/', { replace: true }), 0)
    } catch (caught) {
      const fromServer = firstFieldErrors(caught).password
      if (caught instanceof ApiError && caught.status === 409)
        setBlocked(caught.fieldErrors.reasons ?? [caught.message])
      else if (fromServer) setPasswordError(fromServer)
      else setError(errorMessage(caught, 'Your account could not be deleted.'))
    } finally {
      setPending(false)
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setPassword('')
          clearMessages()
        }
      }}
      trigger={
        <Button variant="destructive" aria-label="Delete account">
          Delete
        </Button>
      }
      title="Delete your account?"
      description="Your name and email are removed and you’re signed out on every device. Records of past payments are kept. This can’t be undone."
      confirmLabel="Delete account"
      destructive
      pending={pending}
      onConfirm={() => void confirm()}
      error={error}
      hold="Deleting…"
    >
      <TextField
        id="delete-account-password"
        label="Your password"
        error={passwordError}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => {
          setPassword(e.target.value)
          setPasswordError(undefined)
        }}
      />
      {blocked.length > 0 && (
        <Notice tone="error" className="mt-3">
          <p>Your account can’t be deleted yet:</p>
          <ul className="mt-1 list-disc pl-5">
            {blocked.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </Notice>
      )}
    </ConfirmDialog>
  )
}
