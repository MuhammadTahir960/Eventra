import { Tick02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useState } from 'react'
import { FormField } from '@/components/FormField'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { isLongEnough } from '../account-fields'

interface PasswordFieldProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  // Show the rules for a new password, ticked as they are met
  rules?: boolean
  error?: string
}

function PasswordRules({ value }: { value: string }) {
  const rules = [
    { label: 'At least 8 characters', met: isLongEnough(value) },
    { label: 'Not all numbers', met: /\D/.test(value) },
  ]
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5">
      {rules.map(({ label, met }) => (
        <span
          key={label}
          className={cn(
            'inline-flex items-center gap-1.5',
            met && 'font-medium text-success',
          )}
        >
          <span aria-hidden className="grid size-3.5 place-items-center">
            {met ? (
              <HugeiconsIcon icon={Tick02Icon} size={14} />
            ) : (
              <span className="size-1 rounded-full bg-current" />
            )}
          </span>
          {met && <span className="sr-only">Done:</span>}
          {label}
        </span>
      ))}
      {/* Only the server knows the list of common passwords */}
      <span>We also check it isn’t a common one.</span>
    </span>
  )
}

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  rules,
  error,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)

  return (
    <FormField
      id={id}
      label={label}
      hint={rules && <PasswordRules value={value} />}
      error={error}
    >
      {(control) => (
        <div className="relative">
          <Input
            {...control}
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            autoComplete={autoComplete}
            // Matches the backend's 128 character limit
            maxLength={128}
            className="pr-16"
          />
          <button
            type="button"
            onClick={() => setVisible((current) => !current)}
            aria-pressed={visible}
            aria-controls={id}
            className="absolute inset-y-0 right-0 rounded-md px-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-hidden"
          >
            {visible ? 'Hide' : 'Show'}
          </button>
        </div>
      )}
    </FormField>
  )
}
