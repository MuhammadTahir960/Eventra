import type { Scope } from '@/features/dashboards/api'
import type { ComponentType } from 'react'
import { Navigate, createBrowserRouter } from 'react-router-dom'
import { AccountShell } from './AccountShell'
import { AppShell } from './AppShell'
import { PageLoadBar, RootLayout } from './RootLayout'
import { RouteError } from './RouteError'
import { WorkspaceShell } from './WorkspaceShell'
import { RequireRole } from '@/features/auth/RequireRole'

// Every page is code-split so the first load only ships the shell.
const page =
  <T,>(load: () => Promise<T>, pick: (module: T) => ComponentType) =>
  async () => ({ Component: pick(await load()) })

const loadHome = page(
  () => import('./HomePage'),
  (m) => m.HomePage,
)
const loadNotFound = page(
  () => import('./NotFoundPage'),
  (m) => m.NotFoundPage,
)
const loadLogin = page(
  () => import('@/features/auth/pages/LoginPage'),
  (m) => m.LoginPage,
)
const loadRegister = page(
  () => import('@/features/auth/pages/RegisterPage'),
  (m) => m.RegisterPage,
)
const loadVerifyEmail = page(
  () => import('@/features/auth/pages/VerifyEmailPage'),
  (m) => m.VerifyEmailPage,
)
const loadForgotPassword = page(
  () => import('@/features/auth/pages/ForgotPasswordPage'),
  (m) => m.ForgotPasswordPage,
)
const loadResetPassword = page(
  () => import('@/features/auth/pages/ResetPasswordPage'),
  (m) => m.ResetPasswordPage,
)
const loadEvents = page(
  () => import('@/features/events/pages/EventsPage'),
  (m) => m.EventsPage,
)
const loadSports = page(
  () => import('@/features/events/pages/SportsPage'),
  (m) => m.SportsPage,
)
const loadEventDetail = page(
  () => import('@/features/events/pages/EventDetailPage'),
  (m) => m.EventDetailPage,
)
const loadSeats = page(
  () => import('@/features/seating/pages/SeatsPage'),
  (m) => m.SeatsPage,
)
const loadCheckout = page(
  () => import('@/features/bookings/pages/CheckoutPage'),
  (m) => m.CheckoutPage,
)
const loadMyTickets = page(
  () => import('@/features/tickets/pages/MyTicketsPage'),
  (m) => m.MyTicketsPage,
)
const loadProfile = page(
  () => import('@/features/auth/pages/ProfilePage'),
  (m) => m.ProfilePage,
)
const loadOrganizerEvents = page(
  () => import('@/features/organizer/pages/OrganizerEventsPage'),
  (m) => m.OrganizerEventsPage,
)
const loadEditEvent = page(
  () => import('@/features/organizer/pages/EditEventPage'),
  (m) => m.EditEventPage,
)
const loadEventSales = (scope: Scope) =>
  page(
    () => import('@/features/organizer/pages/EventSalesPage'),
    (m) => () => <m.EventSalesPage scope={scope} />,
  )
const loadOrganizerDashboard = page(
  () => import('@/features/dashboards/pages/OrganizerDashboardPage'),
  (m) => m.OrganizerDashboardPage,
)
const loadAdminDashboard = page(
  () => import('@/features/dashboards/pages/AdminDashboardPage'),
  (m) => m.AdminDashboardPage,
)
const loadAuditLog = page(
  () => import('@/features/dashboards/pages/AuditLogPage'),
  (m) => m.AuditLogPage,
)
// Pages shared by both workspaces take the role they're shown to
const loadPayouts = (scope: Scope) =>
  page(
    () => import('@/features/organizer/pages/PayoutsPage'),
    (m) => () => <m.PayoutsPage scope={scope} />,
  )
const loadDoor = page(
  () => import('@/features/organizer/pages/DoorPage'),
  (m) => m.DoorPage,
)
const loadTrash = page(
  () => import('@/features/organizer/pages/TrashPage'),
  (m) => m.TrashPage,
)
const loadVenueRequests = (scope: Scope) =>
  page(
    () => import('@/features/organizer/pages/VenueRequestsPage'),
    (m) => () => <m.VenueRequestsPage scope={scope} />,
  )
const loadAdminEvents = page(
  () => import('@/features/admin/pages/AdminEventsPage'),
  (m) => m.AdminEventsPage,
)
const loadUsers = page(
  () => import('@/features/admin/pages/UsersPage'),
  (m) => m.UsersPage,
)
const loadAdminVenues = page(
  () => import('@/features/admin/pages/AdminVenuesPage'),
  (m) => m.AdminVenuesPage,
)
const loadAdminVenue = page(
  () => import('@/features/admin/pages/AdminVenuePage'),
  (m) => m.AdminVenuePage,
)
const loadLayoutEditor = page(
  () => import('@/features/admin/pages/LayoutEditorPage'),
  (m) => m.LayoutEditorPage,
)
const loadAdminSports = page(
  () => import('@/features/admin/pages/AdminSportsPage'),
  (m) => m.AdminSportsPage,
)
const loadCreateEvent = page(
  () => import('@/features/organizer/pages/CreateEventPage'),
  (m) => m.CreateEventPage,
)

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    // The first page's code is still loading: show the bar, not a blank page
    hydrateFallbackElement: <PageLoadBar />,
    // Branded error page instead of React Router's developer screen
    errorElement: <RouteError />,
    children: [
      {
        element: <AccountShell />,
        children: [
          { path: 'login', lazy: loadLogin },
          { path: 'register', lazy: loadRegister },
          { path: 'verify-email', lazy: loadVerifyEmail },
          { path: 'forgot-password', lazy: loadForgotPassword },
          { path: 'reset-password', lazy: loadResetPassword },
        ],
      },
      {
        element: <AppShell />,
        children: [
          { index: true, lazy: loadHome },

          // Public
          { path: 'events', lazy: loadEvents },
          { path: 'sports', lazy: loadSports },
          // Events are addressed by id; the slug is only for the seat-map socket
          { path: 'events/:id', lazy: loadEventDetail },

          // Any signed-in role
          {
            element: <RequireRole roles={['attendee', 'organizer', 'admin']} />,
            children: [
              { path: 'events/:id/seats', lazy: loadSeats },
              { path: 'checkout/:bookingId', lazy: loadCheckout },
              { path: 'bookings', lazy: loadMyTickets },
              // Orders are shown on My tickets; old order links land there
              {
                path: 'bookings/:id',
                element: <Navigate to="/bookings" replace />,
              },
              { path: 'profile', lazy: loadProfile },
            ],
          },

          { path: '*', lazy: loadNotFound },
        ],
      },

      // Back office for organizers and admins
      {
        element: <RequireRole roles={['organizer', 'admin']} />,
        children: [
          {
            element: <WorkspaceShell />,
            children: [
              // Organizers and admins can both create events (the backend allows both)
              { path: 'organizer/events/new', lazy: loadCreateEvent },

              {
                element: <RequireRole roles={['organizer']} />,
                children: [
                  { path: 'organizer', lazy: loadOrganizerDashboard },
                  { path: 'organizer/events', lazy: loadOrganizerEvents },
                  { path: 'organizer/events/:id', lazy: loadEditEvent },
                  {
                    path: 'organizer/events/:id/sales',
                    lazy: loadEventSales('organizer'),
                  },
                  { path: 'organizer/events/:id/door', lazy: loadDoor },
                  { path: 'organizer/payouts', lazy: loadPayouts('organizer') },
                  {
                    path: 'organizer/venue-requests',
                    lazy: loadVenueRequests('organizer'),
                  },
                  { path: 'organizer/trash', lazy: loadTrash },
                ],
              },

              {
                element: <RequireRole roles={['admin']} />,
                children: [
                  { path: 'admin', lazy: loadAdminDashboard },
                  { path: 'admin/events', lazy: loadAdminEvents },
                  { path: 'admin/events/:id', lazy: loadEditEvent },
                  { path: 'admin/events/:id/door', lazy: loadDoor },
                  {
                    path: 'admin/events/:id/sales',
                    lazy: loadEventSales('admin'),
                  },
                  { path: 'admin/audit-log', lazy: loadAuditLog },
                  { path: 'admin/users', lazy: loadUsers },
                  { path: 'admin/payouts', lazy: loadPayouts('admin') },
                  { path: 'admin/venues', lazy: loadAdminVenues },
                  { path: 'admin/venues/new', lazy: loadAdminVenue },
                  { path: 'admin/venues/:id', lazy: loadAdminVenue },
                  {
                    path: 'admin/venues/:id/layouts/:layoutId',
                    lazy: loadLayoutEditor,
                  },
                  { path: 'admin/sports', lazy: loadAdminSports },
                  {
                    path: 'admin/venue-requests',
                    lazy: loadVenueRequests('admin'),
                  },
                  { path: 'admin/trash', lazy: loadTrash },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
])
