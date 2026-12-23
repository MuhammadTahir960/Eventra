import { HugeiconsIcon } from '@hugeicons/react'
import { Search01Icon } from '@hugeicons/core-free-icons'
import type { FormEvent } from 'react'
import { submittedQuery } from '@/lib/submitted-query'
import { cn } from '@/lib/utils'
import { MAX_TEXT_LENGTH } from '@/lib/constants'

// The large search box of the events and sports pages. `value` comes from the
// URL; the key resets the field when it changes from outside (back button)
export function SearchBox({
  id,
  label,
  placeholder,
  value,
  onSearch,
  autoFocus,
  className,
}: {
  id: string
  label: string
  placeholder: string
  value: string
  onSearch: (value: string) => void
  autoFocus?: boolean
  className?: string
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    onSearch(submittedQuery(event))
  }

  return (
    <form
      role="search"
      key={value}
      onSubmit={handleSubmit}
      className={cn('relative', className)}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <HugeiconsIcon
        icon={Search01Icon}
        size={18}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground"
      />
      <input
        id={id}
        name="q"
        type="search"
        defaultValue={value}
        placeholder={placeholder}
        maxLength={MAX_TEXT_LENGTH}
        autoComplete="off"
        autoFocus={autoFocus}
        className="h-12 w-full rounded-xl border border-hairline-strong bg-card pr-4 pl-11 text-base text-ellipsis outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 lg:h-14 lg:pl-12 lg:text-[17px]"
      />
    </form>
  )
}
