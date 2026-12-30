// Quick checks shared by sign-up, the profile and password pages; the server
// checks everything again

export interface NameValues {
  first_name: string
  last_name: string
}

export interface UsernameValues {
  username: string
}

export interface PayoutValues {
  provider: string
  holder_name: string
}

export type FieldErrors<T> = Partial<Record<keyof T, string>>

export function nameErrors(values: Partial<NameValues>) {
  const errors: FieldErrors<NameValues> = {}
  if (!values.first_name?.trim()) errors.first_name = 'Enter your first name.'
  if (!values.last_name?.trim()) errors.last_name = 'Enter your last name.'
  return errors
}

export function usernameErrors(values: Partial<UsernameValues>) {
  const errors: FieldErrors<UsernameValues> = {}
  if (!values.username?.trim()) errors.username = 'Choose a username.'
  return errors
}

export function payoutErrors(values: PayoutValues) {
  const errors: FieldErrors<PayoutValues> = {}
  if (!values.provider.trim()) errors.provider = 'Enter the bank or wallet.'
  if (!values.holder_name.trim())
    errors.holder_name = 'Enter the account holder’s name.'
  return errors
}

export const isLongEnough = (password: string) => password.length >= 8

export const TOO_SHORT = 'Use at least 8 characters.'
