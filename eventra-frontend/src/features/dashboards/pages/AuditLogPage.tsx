import { useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { SearchForm } from '@/components/SearchForm'
import { NativeSelect } from '@/components/ui/native-select'
import { errorMessage } from '@/lib/api-client'
import { pageParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { usePageTitle } from '@/lib/use-page-title'
import { useAuditLog, type AuditFilters } from '../api'
import { AuditList } from '../components/AuditList'
import { AUDIT_ACTION_GROUPS, AUDIT_ACTIONS } from '../constants'

export function AuditLogPage() {
  usePageTitle('Audit log')
  // Filters live in the URL, checked against an allow-list (as on Users)
  const [params, setParams] = useSearchParams()
  const action = params.get('action') ?? ''
  const filters: AuditFilters = {
    search: (params.get('q') ?? '').slice(0, 100),
    action: AUDIT_ACTIONS.has(action) ? action : '',
    page: pageParam(params.get('page')),
  }
  function setFilters(next: AuditFilters) {
    setParams(
      listParams({ q: next.search, action: next.action, page: next.page }),
    )
  }
  const log = useAuditLog(filters)

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        size="md"
        title={
          <>
            Who did what, <span className="font-turn">and when.</span>
          </>
        }
        description="Every action on events, money, venues and roles, newest first. Entries can’t be edited or deleted."
      />

      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchForm
          id="audit-search"
          label="Search events or people"
          placeholder="Search events or people…"
          value={filters.search}
          onSearch={(search) => setFilters({ ...filters, search, page: 1 })}
        />
        <label htmlFor="audit-action" className="sr-only">
          Action
        </label>
        <NativeSelect
          id="audit-action"
          className="sm:w-60"
          value={filters.action}
          onChange={(e) =>
            setFilters({ ...filters, action: e.target.value, page: 1 })
          }
        >
          <option value="">All actions</option>
          {AUDIT_ACTION_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.actions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </NativeSelect>
      </div>

      {log.isError ? (
        <Notice tone="error">
          {errorMessage(log.error, 'The audit log could not be loaded.')}
        </Notice>
      ) : !log.data ? (
        <LoadingBlock label="Loading the audit log" className="h-64" />
      ) : log.data.results.length === 0 ? (
        <EmptyState
          title="Nothing matches"
          body="Try another name or action."
        />
      ) : (
        <>
          <AuditList entries={log.data.results} />
          <Pagination
            page={filters.page}
            count={log.data.count}
            hasPrevious={Boolean(log.data.previous)}
            hasNext={Boolean(log.data.next)}
            onPage={(page) => setFilters({ ...filters, page })}
          />
        </>
      )}
    </div>
  )
}
