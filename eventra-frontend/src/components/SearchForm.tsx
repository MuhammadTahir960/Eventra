import { HugeiconsIcon } from '@hugeicons/react'
import { Search01Icon } from '@hugeicons/core-free-icons'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MAX_TEXT_LENGTH } from '@/lib/constants'
import { submittedQuery } from '@/lib/submitted-query'
import { cn } from '@/lib/utils'

// `value` comes from the URL; the key resets the box when it changes (back
// button). `large` is the public pages' box: an icon, and Enter to search
export function SearchForm({
  id,
  label,
  placeholder,
  value,
  onSearch,
  large = false,
  className,
}: {
  id: string
  label: string
  placeholder: string
  value: string
  onSearch: (value: string) => void
  large?: boolean
  className?: string
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    onSearch(submittedQuery(event))
  }

  return (
    <form
      key={value}
      role="search"
      onSubmit={submit}
      className={cn(large ? 'relative' : 'flex flex-1 gap-2', className)}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {large && (
        <HugeiconsIcon
          icon={Search01Icon}
          size={18}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground"
        />
      )}
      <Input
        id={id}
        name="q"
        type="search"
        autoComplete="off"
        maxLength={MAX_TEXT_LENGTH}
        placeholder={placeholder}
        defaultValue={value}
        className={cn(
          large &&
            'h-12 rounded-xl pr-4 pl-11 text-base text-ellipsis lg:h-14 lg:pl-12 lg:text-[17px]',
        )}
      />
      {!large && (
        <Button type="submit" variant="outline">
          Search
        </Button>
      )}
    </form>
  )
}
