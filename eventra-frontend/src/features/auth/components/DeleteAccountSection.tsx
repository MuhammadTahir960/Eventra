import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { ApiError, apiFetch, firstFieldErrors } from '@/lib/api-client'
import { useConfirm } from '@/lib/use-dialog-open'
import { authStore } from '../auth-store'

// Wipes the user's personal details; payment records stay. The server refuses
// (409, with reasons) while tickets, events or money are still in flight.
export function DeleteAccountSection() {
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState(false)
  const request = useMutation({
    mutationFn: () =>
      apiFetch('/auth/me/deletion/', { method: 'POST', body: { password } }),
    onSuccess: () => {
      // The server has already signed this account out everywhere
      authStore.clear()
      toast.success('Your account has been deleted')
      // Signing out makes this page's guard head for /login; going home on the
      // next tick overrides it (navigating first loses the race to the guard)
      setTimeout(() => void navigate('/', { replace: true }), 0)
    },
  })
  const { dialog } = useConfirm(request, 'Your account could not be deleted.')
  const { error } = request
  const blocked =
    error instanceof ApiError && error.status === 409
      ? (error.fieldErrors.reasons ?? [error.message])
      : []
  const passwordError = missing
    ? 'Enter your password.'
    : firstFieldErrors(error).password

  return (
    <ConfirmDialog
      {...dialog}
      error={blocked.length === 0 && !passwordError && dialog.error}
      onOpenChange={(next) => {
        dialog.onOpenChange(next)
        if (!next) setPassword('')
        setMissing(false)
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
      onConfirm={() => (password ? request.mutate() : setMissing(true))}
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
          setMissing(false)
          if (passwordError) request.reset()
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
