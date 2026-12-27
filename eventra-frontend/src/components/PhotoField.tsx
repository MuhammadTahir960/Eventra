import { useEffect, useMemo, type ComponentProps } from 'react'
import { FormField } from '@/components/FormField'
import { MAX_PHOTO_MB, PHOTO_TYPES } from '@/lib/photo'
import { cn } from '@/lib/utils'

export function PhotoInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      {...props}
      type="file"
      accept={PHOTO_TYPES}
      className={cn(
        'text-sm file:mr-3 file:h-11 file:rounded-md file:border file:border-hairline-strong file:bg-card file:px-3 file:text-sm file:font-medium hover:file:bg-muted',
        className,
      )}
    />
  )
}

// Fills the box where a photo would be
export function NoPhoto({ text = 'No photo yet' }: { text?: string }) {
  return (
    <span className="grid size-full place-items-center text-sm text-muted-foreground">
      {text}
    </span>
  )
}

// Picks one photo and shows it, or the saved one, before it's uploaded
export function PhotoField({
  id,
  label,
  hint,
  saved,
  file,
  error,
  disabled,
  onChange,
}: {
  id: string
  label: string
  hint: string
  // URL of the photo already stored
  saved?: string | null
  file: File | null
  error?: string
  disabled?: boolean
  onChange: (file: File | null) => void
}) {
  // One preview URL per chosen file, released when the file changes or the form closes
  const preview = useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file],
  )
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )
  const shown = preview ?? saved

  return (
    <FormField
      id={id}
      label={label}
      hint={`JPEG, PNG or WebP, up to ${MAX_PHOTO_MB} MB. ${hint}`}
      error={error}
    >
      {(control) => (
        <div className="flex max-w-sm flex-col gap-3">
          <div className="aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted">
            {shown ? (
              <img
                src={shown}
                alt="Photo preview"
                className="size-full object-cover"
              />
            ) : (
              <NoPhoto />
            )}
          </div>
          <PhotoInput
            {...control}
            disabled={disabled}
            onChange={(e) => onChange(e.target.files?.[0] ?? null)}
          />
        </div>
      )}
    </FormField>
  )
}
