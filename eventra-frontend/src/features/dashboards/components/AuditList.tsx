import { Link } from 'react-router-dom'
import { StatusBadge } from '@/components/StatusBadge'
import { TableFrame } from '@/components/TableFrame'
import { formatDateTime } from '@/lib/format'
import type { AuditEntry } from '../api'
import { auditDetails } from '../audit-text'
import { salesPath } from '../paths'

function What({ entry }: { entry: AuditEntry }) {
  return (
    <>
      {entry.target_type === 'event' ? (
        <Link
          to={salesPath('admin', entry.target_id)}
          className="font-semibold underline-offset-4 hover:underline"
        >
          {entry.target_name}
        </Link>
      ) : (
        <span className="font-semibold">{entry.target_name}</span>
      )}{' '}
      <span className="text-muted-foreground">{auditDetails(entry)}</span>
    </>
  )
}

const PHONE_INLINE =
  'align-top max-sm:inline-block max-sm:border-0 max-sm:py-1 max-sm:pr-0 max-sm:align-middle'

// The dashboard's box (compact) and the audit log page's table
export function AuditList({
  entries,
  compact = false,
}: {
  entries: AuditEntry[]
  compact?: boolean
}) {
  if (compact) {
    return (
      <ol className="flex-1 panel px-5 py-1">
        {entries.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-wrap gap-x-4 gap-y-0.5 border-b border-border py-2.5 text-body last:border-b-0"
          >
            <span className="tabular flex-[0_0_8.5rem] text-sm text-muted-foreground">
              {formatDateTime(entry.created_at)}
            </span>
            <span className="min-w-0 flex-[1_1_16rem]">
              <span className="text-muted-foreground">{entry.actor_name}:</span>{' '}
              <What entry={entry} />
            </span>
          </li>
        ))}
        {entries.length === 0 && (
          <li className="py-3 text-sm text-muted-foreground">
            Nothing recorded yet.
          </li>
        )}
      </ol>
    )
  }

  return (
    <TableFrame>
      <caption className="sr-only">Audit log, newest first</caption>
      {/* Phones stack each entry: when, who and the action on one line,
          the details below */}
      <thead className="max-sm:hidden">
        <tr>
          <th scope="col">When</th>
          <th scope="col">Who</th>
          <th scope="col">Action</th>
          <th scope="col">Details</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr
            key={entry.id}
            className="max-sm:block max-sm:border-b max-sm:border-border max-sm:py-2 max-sm:last:border-b-0"
          >
            <td
              className={`tabular whitespace-nowrap text-muted-foreground ${PHONE_INLINE}`}
            >
              {formatDateTime(entry.created_at)}
            </td>
            <td className={`font-semibold whitespace-nowrap ${PHONE_INLINE}`}>
              {entry.actor_name}
              <span className="block text-caption font-normal text-muted-foreground max-sm:inline max-sm:pl-1.5">
                @{entry.actor_username}
              </span>
            </td>
            <td className={PHONE_INLINE}>
              <StatusBadge tone="neutral">{entry.action_label}</StatusBadge>
            </td>
            <td className="align-top max-sm:block max-sm:border-0 max-sm:pt-1">
              <What entry={entry} />
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  )
}
