import type { ComponentProps, ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { FormField } from './FormField'

// A FormField around one Input; every other prop goes to the input
export function TextField({
  id,
  label,
  hint,
  error,
  ...input
}: Omit<ComponentProps<typeof Input>, 'id'> & {
  id: string
  label: string
  hint?: ReactNode
  error?: string
}) {
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      {(control) => <Input {...control} {...input} />}
    </FormField>
  )
}
