import { formatMoney } from '@/lib/format'

export function TotalRow({
  label,
  total,
  currency,
}: {
  label: string
  total: string
  currency: string | null | undefined
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <span>{label}</span>
      <span className="tabular ml-auto font-display text-[clamp(1.75rem,9vw,2.5rem)] leading-none text-flame lg:text-[clamp(2.5rem,4vw,3.75rem)] lg:leading-none">
        {formatMoney(total, currency)}
      </span>
    </div>
  )
}
