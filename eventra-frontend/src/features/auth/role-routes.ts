import type { Scope } from '@/features/dashboards/api'
import type { Role } from './auth-store'

// Where each role lands after login
export const ROLE_HOME: Record<Role, string> = {
  attendee: '/events',
  organizer: '/organizer',
  admin: '/admin',
}

export interface NavItem {
  to: string
  label: string
  // Match only this exact path (so "My events" isn't active on "Create event")
  end?: boolean
}

// Sidebar links of the workspace shell. Server permissions remain the real gate.
export const WORKSPACE_NAV: Record<Scope, NavItem[]> = {
  organizer: [
    { to: '/organizer', label: 'Dashboard', end: true },
    { to: '/organizer/events', label: 'My events', end: true },
    { to: '/organizer/events/new', label: 'Create event' },
    { to: '/organizer/payouts', label: 'Payouts' },
    { to: '/organizer/venue-requests', label: 'Venue requests' },
    { to: '/organizer/trash', label: 'Trash' },
  ],
  admin: [
    { to: '/admin', label: 'Dashboard', end: true },
    { to: '/admin/events', label: 'Events' },
    { to: '/organizer/events/new', label: 'Create event' },
    { to: '/admin/users', label: 'Users' },
    { to: '/admin/payouts', label: 'Payouts' },
    { to: '/admin/venues', label: 'Venues' },
    { to: '/admin/sports', label: 'Sports' },
    { to: '/admin/venue-requests', label: 'Venue requests' },
    { to: '/admin/audit-log', label: 'Audit log' },
    { to: '/admin/trash', label: 'Trash' },
  ],
}

export const WORKSPACE_LABEL: Record<Scope, string> = {
  organizer: 'Organizer workspace',
  admin: 'Admin workspace',
}
