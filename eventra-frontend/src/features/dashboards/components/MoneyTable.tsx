import { TableFrame } from '@/components/TableFrame'
import { formatMoney, plural } from '@/lib/format'
import { toCents } from '@/lib/money'
import type { MoneyRow, Scope } from '../api'

function Amount({
  value,
  currency,
  strong = false,
}: {
  value: string
  currency: string
  strong?: boolean
}) {
  if (toCents(value) === 0)
    return <span className="text-muted-foreground">None</span>
  return (
    <span className={strong ? 'font-semibold' : undefined}>
      {formatMoney(value, currency)}
    </span>
  )
}

export function MoneyTable({
  rows,
  scope,
}: {
  rows: MoneyRow[]
  scope: Scope
}) {
  return (
    <TableFrame>
      <caption className="sr-only">Money by currency, all time</caption>
      <thead>
        <tr>
          <th scope="col">Currency</th>
          <th scope="col" className="num">
            Gross sales
          </th>
          <th scope="col" className="num">
            Refunded
          </th>
          <th scope="col" className="num">
            {scope === 'admin' ? 'Eventra earned' : 'Your share'}
          </th>
          <th scope="col" className="num">
            Paid out
          </th>
          <th scope="col" className="num">
            Ready to send
          </th>
          <th scope="col" className="num">
            Held until events end
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.currency}>
            <th scope="row" className="font-semibold text-foreground">
              {row.currency.toUpperCase()}
              <span className="tabular block text-caption font-normal text-muted-foreground">
                {plural(row.tickets, 'ticket')}
              </span>
            </th>
            <td className="num">
              <Amount value={row.gross} currency={row.currency} />
            </td>
            <td className="num text-muted-foreground">
              <Amount value={row.refunded} currency={row.currency} />
            </td>
            <td className="num">
              {scope === 'admin' ? (
                <>
                  <Amount value={row.earned!} currency={row.currency} strong />
                  <span className="block text-caption text-muted-foreground">
                    {toCents(row.to_come!) === 0
                      ? 'Nothing to come'
                      : `${formatMoney(row.to_come!, row.currency)} to come`}
                  </span>
                </>
              ) : (
                <Amount value={row.share} currency={row.currency} strong />
              )}
            </td>
            <td className="num">
              <Amount value={row.paid_out} currency={row.currency} />
            </td>
            <td className="num">
              <Amount value={row.ready} currency={row.currency} strong />
            </td>
            <td className="num">
              <Amount value={row.held} currency={row.currency} />
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  )
}
