import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api-client'
import { authApi } from '../api'
import { AuthLayout } from '../components/AuthLayout'
import { usePageTitle } from '@/lib/use-page-title'

// Step 1 of a reset. The backend always answers the same way, whether or not
// the email has an account, so this screen never reveals which emails exist.
export function ForgotPasswordPage() {
  usePageTitle('Reset your password')
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setPending(true)
    try {
      await authApi.requestPasswordReset(email.trim())
      setSent(true)
    } catch (caught) {
      // Mostly the 5-per-hour limit
      setError(errorMessage(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthLayout
      {...(sent
        ? { title: 'Check your', turn: 'email.' }
        : {
            title: 'Reset your',
            turn: 'password.',
            description: 'Enter your email and we’ll send you a reset link.',
          })}
      footer={
        <Link to="/login" className="link-block text-[15px]">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <Notice tone="success">
          If an account exists for that email, a reset link is on its way. It
          expires in 1 hour.
        </Notice>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-5"
          noValidate
        >
          {error && <Notice tone="error">{error}</Notice>}
          <TextField
            id="forgot-email"
            label="Email"
            type="email"
            spellCheck={false}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
          />
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            disabled={pending || !email}
          >
            {pending ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
