import { useMutation } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { ApiError, errorMessage } from '@/lib/api-client'
import { authApi } from '../api'
import { AuthLayout } from '../components/AuthLayout'
import { usePageTitle } from '@/lib/use-page-title'

export function VerifyEmailPage() {
  usePageTitle('Verify your email')
  const [params] = useSearchParams()
  const token = params.get('token')

  // Verifying changes the account, so it's a mutation, sent once per link
  const result = useMutation({ mutationFn: authApi.verifyEmail })
  const { mutate } = result
  useEffect(() => {
    if (token) mutate(token)
  }, [token, mutate])

  // A pop-up is easily missed when arriving from an email, so the sign-in page
  // says it above the form
  if (result.isSuccess)
    return <Navigate to="/login" replace state={{ verified: true }} />

  const badLink =
    !token || (result.error instanceof ApiError && result.error.status === 400)

  return (
    <AuthLayout title="Verify your" turn="email.">
      {badLink ? (
        <>
          <Notice tone="error">
            This link is incomplete or has expired. Sign up again with the same
            email and we’ll send you a new one.
          </Notice>
          <ButtonLink
            variant="primary"
            size="lg"
            className="w-full"
            to="/register"
          >
            Sign up again
          </ButtonLink>
        </>
      ) : result.isError ? (
        <>
          <Notice tone="error">
            {errorMessage(result.error, 'We could not verify your email.')}
          </Notice>
          <Button size="lg" className="w-full" onClick={() => mutate(token)}>
            Try again
          </Button>
        </>
      ) : (
        <Notice>Verifying your email…</Notice>
      )}
    </AuthLayout>
  )
}
