import { useState, type FormEvent } from 'react'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { UserAvatar } from '@/components/UserAvatar'
import { Button } from '@/components/ui/button'
import { apiFetch, formErrors } from '@/lib/api-client'
import { RESET_TIME } from '@/lib/constants'
import {
  nameErrors,
  payoutErrors,
  type NameValues,
  type PayoutValues,
  type UsernameValues,
  usernameErrors,
} from '../account-fields'
import {
  GENDER_LABEL,
  PAYOUT_METHOD_LABEL,
  authStore,
  useAuth,
  type SessionUser,
} from '../auth-store'
import {
  NameFields,
  PayoutFields,
  UsernameField,
} from '../components/AccountFields'
import { ChangePasswordSection } from '../components/ChangePasswordSection'
import { DeleteAccountSection } from '../components/DeleteAccountSection'
import { ProfilePass } from '../components/ProfilePass'
import { usePageTitle } from '@/lib/use-page-title'

type Editable = Pick<SessionUser, 'gender'> &
  NameValues &
  UsernameValues &
  PayoutValues

const GENDERS = Object.keys(GENDER_LABEL) as (keyof typeof GENDER_LABEL)[]

export function ProfilePage() {
  usePageTitle('Profile')
  const { user } = useAuth()
  // RequireRole guarantees a signed-in user on this route
  const current = user as SessionUser
  const account = current.payout_account ?? null
  const [values, setValues] = useState<Editable>({
    first_name: current.first_name,
    last_name: current.last_name,
    username: current.username,
    gender: current.gender,
    provider: account?.provider ?? '',
    holder_name: account?.holder_name ?? '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<{
    tone: 'success' | 'error'
    text: string
  } | null>(null)
  const [pending, setPending] = useState(false)

  const payoutChanged =
    account !== null &&
    (values.provider !== account.provider ||
      values.holder_name !== account.holder_name)
  const changed =
    values.first_name !== current.first_name ||
    values.last_name !== current.last_name ||
    values.username !== current.username ||
    values.gender !== current.gender ||
    payoutChanged

  function edit(change: Partial<Editable>) {
    setValues({ ...values, ...change })
    setStatus(null)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const payout = account ? payoutErrors(values) : {}
    const clientErrors = {
      ...nameErrors(values),
      ...usernameErrors(values),
      ...Object.fromEntries(
        Object.entries(payout).map(([k, v]) => [`payout_account.${k}`, v]),
      ),
    }
    setErrors(clientErrors)
    setStatus(null)
    if (Object.keys(clientErrors).length > 0) return

    setPending(true)
    try {
      const updated = await apiFetch<SessionUser>('/auth/me/', {
        method: 'PATCH',
        body: {
          first_name: values.first_name.trim(),
          last_name: values.last_name.trim(),
          username: values.username.trim(),
          gender: values.gender,
          ...(payoutChanged
            ? {
                payout_account: {
                  provider: values.provider.trim(),
                  holder_name: values.holder_name.trim(),
                },
              }
            : {}),
        },
      })
      authStore.setUser(updated)
      // The server stores it in small letters
      setValues((latest) => ({ ...latest, username: updated.username }))
      setStatus({ tone: 'success', text: 'Profile saved.' })
    } catch (caught) {
      const { fields, message } = formErrors(
        caught,
        'Your profile could not be saved. Please try again.',
      )
      setErrors(fields)
      if (message) setStatus({ tone: 'error', text: message })
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="gutter mx-auto grid max-w-[1264px] max-md:overflow-x-clip gap-9 pb-16 md:grid-cols-[17.5rem_minmax(0,1fr)] md:gap-12 lg:grid-cols-[25rem_minmax(0,1fr)] lg:gap-22">
      <ProfilePass
        name={`${values.first_name} ${values.last_name}`.trim()}
        user={{
          ...current,
          ...values,
          avatar: values.gender ? `avatar-${values.gender}` : null,
        }}
      />

      <div className="flex flex-col gap-8 md:pt-14">
        <PageHeader
          title={
            <>
              Your <span className="font-turn">profile</span>
            </>
          }
        />

        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-6"
          noValidate
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <NameFields
              idPrefix="profile"
              values={values}
              errors={errors}
              onChange={edit}
            />
            <UsernameField
              idPrefix="profile"
              hint={
                current.is_demo
                  ? undefined
                  : 'Only used inside Eventra. You sign in with your email.'
              }
              readOnly={current.is_demo}
              values={values}
              errors={errors}
              onChange={edit}
            />
          </div>
          <fieldset
            aria-describedby={
              errors.gender ? 'profile-gender-error' : undefined
            }
          >
            <legend className="mb-1.5 text-sm font-medium">Gender</legend>
            <div className="flex gap-2">
              {/* The server picks the avatar from the gender */}
              {GENDERS.map((value) => (
                <label
                  key={value}
                  className="flex w-22 cursor-pointer flex-col items-center gap-1.5 rounded-2xl border border-transparent px-2 pt-3 pb-2 text-sm transition-colors hover:bg-muted has-checked:border-ink has-checked:bg-card has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
                >
                  <input
                    type="radio"
                    name="gender"
                    value={value}
                    checked={values.gender === value}
                    onChange={() => edit({ gender: value })}
                    className="sr-only"
                  />
                  <UserAvatar
                    user={{ ...current, avatar: `avatar-${value}` }}
                    size={56}
                  />
                  {GENDER_LABEL[value]}
                </label>
              ))}
            </div>
            {errors.gender && (
              <p
                id="profile-gender-error"
                className="mt-1.5 text-sm text-danger"
              >
                {errors.gender}
              </p>
            )}
          </fieldset>
          {account && (
            <section
              aria-labelledby="profile-payout-heading"
              className="flex flex-col gap-5 border-t border-border pt-6"
            >
              <div>
                <h2
                  id="profile-payout-heading"
                  className="font-display text-2xl"
                >
                  Payouts
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {PAYOUT_METHOD_LABEL[account.method]} ·{' '}
                  {account.account_number}. The method and number can’t be
                  changed.
                </p>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <PayoutFields
                  idPrefix="profile"
                  method={account.method}
                  values={values}
                  errors={{
                    provider: errors['payout_account.provider'],
                    holder_name: errors['payout_account.holder_name'],
                  }}
                  onChange={edit}
                />
              </div>
            </section>
          )}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full sm:w-fit"
            disabled={!changed || pending}
          >
            {pending ? 'Saving…' : 'Save changes'}
          </Button>
          {status && <Notice tone={status.tone}>{status.text}</Notice>}
        </form>

        {current.is_demo ? (
          <p className="border-t border-border pt-5 text-muted-foreground">
            This is a demo account. Its username is fixed, and it has no
            password to change. It’s deleted tonight at {RESET_TIME}.
          </p>
        ) : (
          <div>
            <ChangePasswordSection email={current.email} />
            <section className="flex items-center justify-between gap-6 border-t border-border py-4">
              <div>
                <h2 className="font-semibold">Delete account</h2>
                <p className="text-sm text-muted-foreground">
                  Removes your name and email
                </p>
              </div>
              <DeleteAccountSection />
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
