import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { ErrorSummary, type ErrorItem } from '@/components/ErrorSummary'
import { FormField } from '@/components/FormField'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { NativeSelect } from '@/components/ui/native-select'
import { ApiError, errorMessage, firstFieldErrors } from '@/lib/api-client'
import { DEMO_ENABLED } from '@/lib/config'
import { RESET_TIME } from '@/lib/constants'
import { authApi, type IssuedAccountNumber, type RegisterPayload } from '../api'
import {
  isLongEnough,
  nameErrors,
  payoutErrors,
  TOO_SHORT,
  usernameErrors,
  type PayoutValues,
} from '../account-fields'
import {
  GENDER_LABEL,
  PAYOUT_METHOD_LABEL,
  useAuth,
  type PayoutMethod,
} from '../auth-store'
import {
  NameFields,
  PayoutFields,
  UsernameField,
} from '../components/AccountFields'
import { AuthLayout } from '../components/AuthLayout'
import { PasswordField } from '../components/PasswordField'
import { Turnstile } from '../components/Turnstile'
import { ROLE_HOME } from '../role-routes'
import { usePageTitle } from '@/lib/use-page-title'

type FieldName =
  | 'role'
  | 'first_name'
  | 'last_name'
  | 'username'
  | 'email'
  | 'password'
  | 'gender'
  | 'method'
  | 'provider'
  | 'holder_name'
  | 'account_number'

interface PayoutDraft extends PayoutValues {
  method: PayoutMethod | ''
}

type Errors = Partial<Record<FieldName, string>>

// DOM ids, so the error summary can focus the right control
const FIELD_ID: Record<FieldName, string> = {
  role: 'reg-role-attendee',
  first_name: 'reg-first-name',
  last_name: 'reg-last-name',
  username: 'reg-username',
  email: 'reg-email',
  password: 'reg-password',
  gender: 'reg-gender',
  method: 'reg-payout-method',
  provider: 'reg-payout-provider',
  holder_name: 'reg-payout-holder',
  account_number: 'reg-payout-number',
}

// The server's nested keys, mapped onto this form's fields
const PAYOUT_FIELD: Record<string, FieldName> = {
  'payout_account.method': 'method',
  'payout_account.provider': 'provider',
  'payout_account.holder_name': 'holder_name',
  'payout_account.number_token': 'account_number',
}

// Quick checks to save a round trip. The server validates everything again
// (password strength, for one) and its answer is the one that counts.
function validate(
  values: Partial<RegisterPayload>,
  payout: PayoutDraft,
  issued: IssuedAccountNumber | null,
): Errors {
  const errors: Errors = {
    ...nameErrors(values),
    ...usernameErrors(values),
    ...(values.role === 'organizer' ? payoutErrors(payout) : {}),
  }
  if (!values.email?.includes('@'))
    errors.email = 'Enter a valid email address.'
  if (!isLongEnough(values.password ?? '')) errors.password = TOO_SHORT
  if (!values.gender) errors.gender = 'Choose an option.'
  if (values.role === 'organizer') {
    if (!payout.method) errors.method = 'Choose how you want to be paid.'
    if (!issued) errors.account_number = 'Wait for your account number.'
  }
  return errors
}

const ROLE_OPTIONS = [
  {
    value: 'attendee',
    label: 'Going out',
    description: 'Find events and buy tickets.',
  },
  {
    value: 'organizer',
    label: 'Organizing',
    description: 'List events. An Eventra admin reviews each one.',
  },
] as const

export function RegisterPage() {
  usePageTitle('Create account')
  const { user } = useAuth()
  // "Become an organizer" links preselect the organizer role
  const [params] = useSearchParams()
  const [values, setValues] = useState<Partial<RegisterPayload>>(() => ({
    role: params.get('role') === 'organizer' ? 'organizer' : 'attendee',
  }))
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState(0)
  const [pending, setPending] = useState(false)
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null)
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  const [payout, setPayout] = useState<PayoutDraft>({
    method: '',
    provider: '',
    holder_name: '',
  })
  // Eventra assigns the number; the form only shows it, locked
  const [issued, setIssued] = useState<IssuedAccountNumber | null>(null)
  const isOrganizer = values.role === 'organizer'
  // Kept across role switches; cleared (and so re-fetched) only when the server refuses it
  useEffect(() => {
    if (!isOrganizer || issued) return
    let cancelled = false
    authApi
      .issueAccountNumber()
      .then((number) => !cancelled && setIssued(number))
      .catch(
        (caught) =>
          !cancelled &&
          setErrors((current) => ({
            ...current,
            account_number: errorMessage(
              caught,
              'We couldn’t get your account number. Reload the page.',
            ),
          })),
      )
    return () => {
      cancelled = true
    }
  }, [isOrganizer, issued])

  if (user) return <Navigate to={ROLE_HOME[user.role]} replace />

  // Check-your-email screen: the account stays inactive until verified
  if (registeredEmail) {
    return (
      <AuthLayout title="Check your" turn="email.">
        <Notice tone="success">
          We sent an email to{' '}
          <strong className="break-all">{registeredEmail}</strong>. Follow it to
          finish signing up, then sign in. If you already have an account, the
          email says how to get back in.
        </Notice>
        <ButtonLink variant="primary" size="lg" className="w-full" to="/login">
          Go to sign in
        </ButtonLink>
      </AuthLayout>
    )
  }

  function setField<K extends keyof RegisterPayload>(
    name: K,
    value: RegisterPayload[K] | '',
  ) {
    setValues((current) => ({ ...current, [name]: value }))
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError(null)

    const clientErrors = validate(values, payout, issued)
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors)
      setFocusKey((key) => key + 1)
      return
    }
    setErrors({})
    if (!captchaToken) {
      setFormError('Please complete the security check.')
      return
    }

    setPending(true)
    try {
      const created = await authApi.register({
        ...(values as RegisterPayload),
        captcha_token: captchaToken,
        ...(isOrganizer && issued
          ? {
              payout_account: {
                method: payout.method as PayoutMethod,
                provider: payout.provider.trim(),
                holder_name: payout.holder_name.trim(),
                number_token: issued.token,
              },
            }
          : {}),
      })
      setRegisteredEmail(created.email)
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        (caught.status === 400 || caught.status === 409)
      ) {
        // Map the backend's per-field messages onto our form
        const server = firstFieldErrors(caught)
        const serverErrors: Errors = {}
        for (const name of Object.keys(FIELD_ID) as FieldName[]) {
          if (server[name]) serverErrors[name] = server[name]
        }
        for (const [key, name] of Object.entries(PAYOUT_FIELD)) {
          if (server[key]) serverErrors[name] = server[key]
        }
        if (server.payout_account) setFormError(server.payout_account)
        // An expired or already-used number: show a fresh one
        if (serverErrors.account_number) {
          setIssued(null)
          serverErrors.account_number = `${serverErrors.account_number} We’ve given you a new one.`
        }
        setErrors(serverErrors)
        if (Object.keys(serverErrors).length === 0) setFormError(caught.message)
        setFocusKey((key) => key + 1)
      } else {
        // 429 (5 sign-ups per hour) and server errors
        setFormError(errorMessage(caught))
      }
    } finally {
      setPending(false)
      // Each check works once: get a fresh one for the next try
      setCaptchaKey((key) => key + 1)
    }
  }

  const summary: ErrorItem[] = (Object.keys(FIELD_ID) as FieldName[]).flatMap(
    (name) => {
      const message = errors[name]
      return message ? [{ fieldId: FIELD_ID[name], message }] : []
    },
  )

  return (
    <AuthLayout
      title="Come"
      turn="on in."
      description="It’s free, whether you’re going or organizing."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="link-block text-body">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <ErrorSummary errors={summary} focusKey={focusKey} />
        {formError && <Notice tone="error">{formError}</Notice>}

        {/* Admin can never be chosen here; the backend rejects it too */}
        <fieldset aria-describedby={errors.role ? 'reg-role-error' : undefined}>
          <legend className="mb-1.5 text-sm font-medium">
            What brings you here?
          </legend>
          <div className="grid grid-cols-2 gap-3">
            {ROLE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="group cursor-pointer rounded-2xl border border-hairline-strong p-3.5 transition-colors has-checked:border-ink has-checked:bg-ink has-checked:text-sand has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring sm:p-4"
              >
                <input
                  type="radio"
                  id={`reg-role-${option.value}`}
                  name="role"
                  value={option.value}
                  checked={values.role === option.value}
                  onChange={() => setField('role', option.value)}
                  className="sr-only"
                />
                <span className="block font-display text-lg leading-tight">
                  {option.label}
                </span>
                <span className="mt-0.5 block text-caption leading-snug text-muted-foreground group-has-checked:text-ink-muted">
                  {option.description}
                </span>
              </label>
            ))}
          </div>
          {errors.role && (
            <p id="reg-role-error" className="mt-1.5 text-sm text-danger">
              {errors.role}
            </p>
          )}
        </fieldset>

        <div className="grid grid-cols-2 gap-4">
          <NameFields
            idPrefix="reg"
            values={{
              first_name: values.first_name ?? '',
              last_name: values.last_name ?? '',
            }}
            errors={errors}
            onChange={(change) =>
              setValues((current) => ({ ...current, ...change }))
            }
          />
        </div>

        <UsernameField
          idPrefix="reg"
          hint="3 to 30 characters: small letters, numbers, dots and underscores."
          values={{ username: values.username ?? '' }}
          errors={errors}
          onChange={(change) =>
            setValues((current) => ({ ...current, ...change }))
          }
        />

        <TextField
          id={FIELD_ID.email}
          label="Email"
          error={errors.email}
          type="email"
          spellCheck={false}
          value={values.email ?? ''}
          onChange={(event) => setField('email', event.target.value)}
          autoComplete="email"
        />

        <PasswordField
          id={FIELD_ID.password}
          label="Password"
          value={values.password ?? ''}
          onChange={(value) => setField('password', value)}
          autoComplete="new-password"
          rules
          error={errors.password}
        />

        <FormField id={FIELD_ID.gender} label="Gender" error={errors.gender}>
          {(control) => (
            <NativeSelect
              {...control}
              value={values.gender ?? ''}
              onChange={(event) =>
                setField(
                  'gender',
                  event.target.value as RegisterPayload['gender'],
                )
              }
            >
              <option value="" disabled>
                Select…
              </option>
              {Object.entries(GENDER_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>

        {isOrganizer && (
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-1.5 text-sm font-medium">
              Payout details
            </legend>
            <p className="-mt-2 text-xs text-muted-foreground">
              Where your payouts are sent after each event.
            </p>
            <FormField
              id={FIELD_ID.method}
              label="Paid to"
              error={errors.method}
            >
              {(control) => (
                <NativeSelect
                  {...control}
                  value={payout.method}
                  onChange={(event) =>
                    setPayout({
                      ...payout,
                      method: event.target.value as PayoutMethod,
                    })
                  }
                >
                  <option value="" disabled>
                    Select…
                  </option>
                  {Object.entries(PAYOUT_METHOD_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <PayoutFields
                idPrefix="reg"
                method={payout.method || 'bank'}
                values={payout}
                errors={errors}
                onChange={(change) => setPayout({ ...payout, ...change })}
              />
            </div>
            <TextField
              id={FIELD_ID.account_number}
              label="Account number"
              hint="Assigned by Eventra. It can’t be changed."
              error={errors.account_number}
              readOnly
              value={
                issued
                  ? issued.number.replace(/(\d{4})(?=\d)/g, '$1 ')
                  : 'Getting your number…'
              }
              className="bg-muted font-mono tabular-nums"
            />
          </fieldset>
        )}

        {DEMO_ENABLED && (
          <Notice tone="warning">
            <strong className="block font-semibold">
              This account lasts until tonight.
            </strong>
            Accounts and tickets are deleted every night at {RESET_TIME}. Anyone
            can try the admin demo, so other visitors may see your name,
            username and payout name, and change or cancel events. Your email
            stays hidden.
          </Notice>
        )}

        <Turnstile onToken={setCaptchaToken} resetKey={captchaKey} />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          disabled={pending}
        >
          {pending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  )
}
