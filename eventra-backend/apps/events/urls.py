from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.seating.views import (
    EventSeatDetailView,
    EventSeatHoldDetailView,
    EventSeatHoldView,
    EventSeatListView,
)

from .views import (
    EventApproveView,
    EventRejectView,
    EventRetryRefundsView,
    EventViewSet,
    OrganizerEventListView,
)

router = SimpleRouter()
router.register("events", EventViewSet, basename="event")

urlpatterns = router.urls + [
    path(
        "events/<uuid:event_id>/seats/",
        EventSeatListView.as_view(),
        name="event-seats",
    ),
    path(
        "events/<uuid:event_id>/seats/<uuid:seat_id>/",
        EventSeatDetailView.as_view(),
        name="event-seat-detail",
    ),
    path(
        "events/<uuid:event_id>/seat-holds/",
        EventSeatHoldView.as_view(),
        name="event-seat-holds",
    ),
    path(
        "events/<uuid:event_id>/seat-holds/<uuid:seat_id>/",
        EventSeatHoldDetailView.as_view(),
        name="event-seat-hold-detail",
    ),
    path(
        "organizer/events/",
        OrganizerEventListView.as_view(),
        name="organizer-events",
    ),
    path(
        "admin/events/<uuid:event_id>/approve/",
        EventApproveView.as_view(),
        name="admin-event-approve",
    ),
    path(
        "admin/events/<uuid:event_id>/reject/",
        EventRejectView.as_view(),
        name="admin-event-reject",
    ),
    path(
        "admin/events/<uuid:event_id>/retry-refunds/",
        EventRetryRefundsView.as_view(),
        name="admin-event-retry-refunds",
    ),
]
