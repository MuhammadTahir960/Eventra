// "312 of 400 sold" with a bar; the words carry the meaning, the bar repeats it
export function SoldBar({
  sold,
  capacity,
}: {
  sold: number
  capacity: number
}) {
  const percent = capacity > 0 ? Math.round((sold / capacity) * 100) : 0
  return (
    <div className="flex min-w-32 flex-col gap-1.5">
      <p className="tabular text-sm whitespace-nowrap">
        <span className="font-semibold">{sold.toLocaleString()}</span>{' '}
        <span className="text-muted-foreground">
          of {capacity.toLocaleString()} sold
        </span>
      </p>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-foreground"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}
