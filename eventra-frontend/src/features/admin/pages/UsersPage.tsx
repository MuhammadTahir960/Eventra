import { Link, useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { PageHeader } from '@/components/PageHeader'
import { Pagination } from '@/components/Pagination'
import { StatusBadge } from '@/components/StatusBadge'
import { UserAvatar } from '@/components/UserAvatar'
import { NativeSelect } from '@/components/ui/native-select'
import { pageParam, textParam } from '@/lib/ids'
import { listParams } from '@/lib/pagination'
import { useAdminUsers, type AdminUserFilters } from '../api'
import { usePageTitle } from '@/lib/use-page-title'
import { LoadingBlock } from '@/components/LoadingBlock'
import { SearchForm } from '@/components/SearchForm'
import { TableFrame } from '@/components/TableFrame'
import { Facts, Workbench } from '@/components/Workbench'
import { API_BASE_URL } from '@/lib/config'
import { formatDateTime } from '@/lib/format'
import { SELECTED_ROW, useSelection } from '@/lib/use-selection'
import type { AdminUser } from '../api'
import { ROLE_LABEL, useAuth } from '@/features/auth/auth-store'

function ActiveBadge({ user }: { user: AdminUser }) {
  return (
    <StatusBadge tone={user.is_active ? 'success' : 'neutral'}>
      {user.is_active ? 'Active' : 'Inactive'}
    </StatusBadge>
  )
}

function UserPanel({ user }: { user: AdminUser }) {
  const viewer = useAuth().user
  return (
    <>
      <div className="flex items-center gap-3.5">
        <UserAvatar user={user} size={56} />
        <div className="min-w-0">
          <h2 className="font-display text-2xl leading-tight">
            {user.full_name}
          </h2>
          <p className="truncate text-muted-foreground">@{user.username}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <StatusBadge tone="neutral">{ROLE_LABEL[user.role]}</StatusBadge>
        <ActiveBadge user={user} />
      </div>
      <Facts items={[['Joined', formatDateTime(user.created_at)]]} />
      <p className="border-t border-border pt-4 text-sm text-muted-foreground">
        Roles can only be changed in Django admin, so a role change is always
        deliberate and logged.
      </p>
      {/* A demo admin can't sign in there */}
      {!viewer?.is_demo && (
        <a
          href={`${API_BASE_URL}/django-admin/users/user/${user.id}/change/`}
          className="link"
        >
          Open in Django admin →
        </a>
      )}
      <Link
        to={`/admin/audit-log?q=${encodeURIComponent(`@${user.username}`)}`}
        className="link"
      >
        Their actions in the audit log →
      </Link>
    </>
  )
}

export function UsersPage() {
  usePageTitle('Users')
  // Filters live in the URL (see AdminEventsPage), checked against an allow-list
  const [params, setParams] = useSearchParams()
  const role = params.get('role') ?? ''
  const filters: AdminUserFilters = {
    search: textParam(params.get('q')),
    role: Object.hasOwn(ROLE_LABEL, role)
      ? (role as AdminUserFilters['role'])
      : '',
    page: pageParam(params.get('page')),
  }
  function setFilters(next: AdminUserFilters) {
    // The card on show stays through a new page or search
    setParams(
      listParams({
        q: next.search,
        role: next.role,
        page: next.page,
        selected,
      }),
    )
  }
  const users = useAdminUsers(filters)
  const list = users.data?.results ?? []
  const { selected, chosen, open, select, close } = useSelection(
    list,
    (u) => u.id,
  )

  const filterBar = (
    <div className="flex flex-col gap-3 sm:flex-row lg:flex-col xl:flex-row">
      <SearchForm
        id="user-search"
        label="Search by name or username"
        placeholder="Search by name or username…"
        value={filters.search}
        onSearch={(search) => setFilters({ ...filters, search, page: 1 })}
      />
      <label htmlFor="user-role" className="sr-only">
        Role
      </label>
      <NativeSelect
        id="user-role"
        className="sm:w-44 lg:w-full xl:w-44"
        value={filters.role}
        onChange={(e) =>
          setFilters({
            ...filters,
            role: e.target.value as AdminUserFilters['role'],
            page: 1,
          })
        }
      >
        <option value="">All roles</option>
        <option value="attendee">Attendees</option>
        <option value="organizer">Organizers</option>
        <option value="admin">Admins</option>
      </NativeSelect>
    </div>
  )

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Users"
        description="Everyone with an account. Roles can only be changed in Django admin."
      />

      {failedToLoad(users) ? (
        <>
          {filterBar}
          <LoadError query={users} />
        </>
      ) : users.isPending ? (
        <>
          {filterBar}
          <LoadingBlock label="Loading users" className="h-64" />
        </>
      ) : list.length === 0 ? (
        <>
          {filterBar}
          <EmptyState
            outline="rows"
            title="No users"
            turn="match."
            body="Try another name, username or role."
          />
        </>
      ) : (
        <Workbench
          panelKey={selected}
          label="User"
          open={open}
          onBack={close}
          backLabel="Users"
          panel={chosen && <UserPanel user={chosen} />}
          list={
            <>
              {filterBar}
              <TableFrame dimmed={users.isPlaceholderData}>
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col">Role</th>
                    {/* On phones the card shows these */}
                    <th scope="col" className="max-sm:hidden">
                      Account
                    </th>
                    <th scope="col" className="max-sm:hidden">
                      Joined
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((user) => (
                    <tr
                      key={user.id}
                      className={user.id === selected ? SELECTED_ROW : ''}
                    >
                      <td className="sm:min-w-64">
                        <span className="flex items-center gap-3">
                          <UserAvatar user={user} size={32} />
                          <span className="min-w-0">
                            <button
                              type="button"
                              onClick={() => select(user.id)}
                              className="row-button block"
                            >
                              {user.full_name}
                            </button>
                            <span className="block truncate text-caption text-muted-foreground">
                              @{user.username}
                            </span>
                          </span>
                        </span>
                      </td>
                      <td>{ROLE_LABEL[user.role]}</td>
                      <td className="max-sm:hidden">
                        <ActiveBadge user={user} />
                      </td>
                      <td className="tabular text-muted-foreground max-sm:hidden">
                        {formatDateTime(user.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
              <Pagination
                page={filters.page}
                data={users.data}
                onPage={(page) => setFilters({ ...filters, page })}
              />
            </>
          }
        />
      )}
    </div>
  )
}
