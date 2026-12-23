// How many places in a standing area: the server picks which ones
export function QuantityStepper({
  section,
  quantity,
  left,
  onChange,
  disabled,
}: {
  section: string
  quantity: number
  left: number
  onChange: (quantity: number) => void
  disabled?: boolean
}) {
  return (
    <div
      role="group"
      aria-label={`${section} places`}
      className="inline-flex h-11 items-center rounded-full border-[1.5px] border-foreground"
    >
      <button
        type="button"
        aria-label="One fewer"
        disabled={disabled}
        className="size-11 text-lg font-semibold disabled:opacity-50"
        onClick={() => onChange(quantity - 1)}
      >
        −
      </button>
      <output
        aria-live="polite"
        className="tabular w-6 text-center font-semibold"
      >
        {quantity}
      </output>
      <button
        type="button"
        aria-label="One more"
        disabled={disabled || left === 0}
        className="size-11 text-lg font-semibold disabled:opacity-50"
        onClick={() => onChange(quantity + 1)}
      >
        +
      </button>
    </div>
  )
}
