import { Dialog } from '@base-ui/react/dialog'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  DashboardSquare01Icon,
  PreferenceHorizontalIcon,
} from '@hugeicons/core-free-icons'
import { useId, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { CategoryIcon } from '@/features/catalog/CategoryIcon'
import type { Category } from '@/features/catalog/types'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { DATE_OPTIONS } from '../constants'
import { readPlace, type EventFilters } from '../filters'
import type { EventLocation } from '../types'
import { PlaceOptions } from './PlaceOptions'

interface EventFiltersPanelProps {
  filters: EventFilters
  categories: Category[]
  locations: EventLocation[]
  // Called with only the fields that changed; the page resets to 1
  onChange: (changes: Partial<EventFilters>) => void
}

const LABEL = 'text-sm font-semibold'

function CategoryButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[15px] transition-colors lg:min-h-10 [&_svg]:shrink-0',
        selected
          ? 'bg-ink font-semibold text-sand [&_svg]:text-flame'
          : 'hover:bg-muted [&_svg]:text-flame-text',
      )}
    >
      {children}
    </button>
  )
}

// Date, city and category. Every change applies at once.
export function EventFiltersPanel({
  filters,
  categories,
  locations,
  onChange,
}: EventFiltersPanelProps) {
  // The panel can be on the page twice: beside the list and in the sheet
  const id = useId()
  return (
    <div className="flex flex-col gap-6">
      <div role="group" aria-labelledby={`${id}-date`}>
        <p id={`${id}-date`} className={LABEL}>
          Date
        </p>
        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          {DATE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={filters.dates === option.value}
              onClick={() => onChange({ dates: option.value })}
              className={cn(
                'min-h-11 rounded-full border text-sm whitespace-nowrap transition-colors lg:min-h-10 lg:text-[13px]',
                filters.dates === option.value
                  ? 'border-flame bg-flame font-semibold text-ink'
                  : 'border-hairline-strong font-medium hover:bg-muted',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor={`${id}-city`} className={LABEL}>
          City
        </label>
        <NativeSelect
          id={`${id}-city`}
          value={
            filters.city
              ? `${filters.country}:${filters.city}`
              : filters.country
          }
          onChange={(event) => onChange(readPlace(event.target.value))}
          className="mt-2.5 border-hairline-strong"
        >
          <PlaceOptions locations={locations} />
        </NativeSelect>
      </div>

      <div role="group" aria-labelledby={`${id}-category`}>
        <p id={`${id}-category`} className={LABEL}>
          Category
        </p>
        <ul className="-mx-2.5 mt-2">
          <li>
            <CategoryButton
              selected={!filters.category}
              onClick={() => onChange({ category: '' })}
            >
              <HugeiconsIcon
                icon={DashboardSquare01Icon}
                size={18}
                aria-hidden
              />
              All categories
            </CategoryButton>
          </li>
          {categories.map((category) => (
            <li key={category.id}>
              <CategoryButton
                selected={filters.category === category.id}
                onClick={() => onChange({ category: category.id })}
              >
                <CategoryIcon icon={category.icon} />
                {category.name}
              </CategoryButton>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// Phones and tablets: the same panel as a full screen, behind a button
export function EventFiltersSheet({
  count,
  ...panel
}: EventFiltersPanelProps & { count: number | undefined }) {
  const { category, country, dates } = panel.filters
  const active = [category, country, dates].filter(Boolean).length
  return (
    <Dialog.Root>
      <Dialog.Trigger
        render={<Button variant="ink" size="lg" className="lg:hidden" />}
      >
        <HugeiconsIcon icon={PreferenceHorizontalIcon} size={18} aria-hidden />
        Filters{active > 0 && ` (${active})`}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Popup className="fixed inset-0 z-50 flex flex-col bg-sand pt-[env(safe-area-inset-top)] transition-[opacity,translate] duration-200 ease-out outline-none data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0 motion-reduce:transition-none">
          <div className="gutter flex h-16 shrink-0 items-center justify-between border-b border-border">
            <Dialog.Title className="font-display text-2xl">
              Filters
            </Dialog.Title>
            <Dialog.Close
              render={<Button variant="ghost" className="-mr-3 size-11 px-0" />}
              aria-label="Close filters"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={20} aria-hidden />
            </Dialog.Close>
          </div>
          <div className="gutter flex-1 overflow-y-auto overscroll-contain py-6">
            <EventFiltersPanel {...panel} />
          </div>
          <div className="gutter shrink-0 border-t border-border pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Dialog.Close render={<Button size="lg" className="w-full" />}>
              {count === undefined
                ? 'Show events'
                : `Show ${plural(count, 'event')}`}
            </Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
