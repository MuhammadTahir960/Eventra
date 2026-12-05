from django.urls import path

from .views import AdminDashboardView, CompletedEventListView, OrganizerDashboardView

urlpatterns = [
    path(
        "organizer/dashboard/",
        OrganizerDashboardView.as_view(),
        name="organizer-dashboard",
    ),
    path(
        "organizer/events/completed/",
        CompletedEventListView.as_view(scope="organizer"),
        name="organizer-completed-events",
    ),
    path("admin/dashboard/", AdminDashboardView.as_view(), name="admin-dashboard"),
    path(
        "admin/events/completed/",
        CompletedEventListView.as_view(scope="admin"),
        name="admin-completed-events",
    ),
]
