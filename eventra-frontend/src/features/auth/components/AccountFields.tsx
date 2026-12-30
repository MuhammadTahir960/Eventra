import { TextField } from '@/components/TextField'
import type {
  FieldErrors,
  NameValues,
  PayoutValues,
  UsernameValues,
} from '../account-fields'
import { PROVIDER_LABEL, type PayoutMethod } from '../auth-store'

interface FieldsProps<T> {
  // 'reg' or 'profile', the start of each field's DOM id
  idPrefix: string
  values: T
  errors: FieldErrors<T>
  onChange: (change: Partial<T>) => void
}

export function NameFields({
  idPrefix,
  values,
  errors,
  onChange,
}: FieldsProps<NameValues>) {
  return (
    <>
      <TextField
        id={`${idPrefix}-first-name`}
        label="First name"
        error={errors.first_name}
        value={values.first_name}
        onChange={(event) => onChange({ first_name: event.target.value })}
        autoComplete="given-name"
        maxLength={50}
      />
      <TextField
        id={`${idPrefix}-last-name`}
        label="Last name"
        error={errors.last_name}
        value={values.last_name}
        onChange={(event) => onChange({ last_name: event.target.value })}
        autoComplete="family-name"
        maxLength={50}
      />
    </>
  )
}

export function UsernameField({
  idPrefix,
  hint,
  values,
  errors,
  onChange,
  readOnly,
}: FieldsProps<UsernameValues> & { hint?: string; readOnly?: boolean }) {
  return (
    <TextField
      id={`${idPrefix}-username`}
      label="Username"
      hint={hint}
      error={errors.username}
      value={values.username}
      onChange={(event) => onChange({ username: event.target.value })}
      // Not "username": password managers must save the email, which signs you in
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={30}
      readOnly={readOnly}
      className={readOnly ? 'bg-muted' : undefined}
    />
  )
}

export function PayoutFields({
  idPrefix,
  method,
  values,
  errors,
  onChange,
}: FieldsProps<PayoutValues> & { method: PayoutMethod }) {
  return (
    <>
      <TextField
        id={`${idPrefix}-payout-provider`}
        label={PROVIDER_LABEL[method]}
        error={errors.provider}
        value={values.provider}
        onChange={(event) => onChange({ provider: event.target.value })}
        maxLength={100}
      />
      <TextField
        id={`${idPrefix}-payout-holder`}
        label="Account holder"
        error={errors.holder_name}
        value={values.holder_name}
        onChange={(event) => onChange({ holder_name: event.target.value })}
        autoComplete="name"
        maxLength={200}
      />
    </>
  )
}
