from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    CountryListView,
    VenueLayoutDetailView,
    VenueLayoutListCreateView,
    VenueRequestFulfilView,
    VenueRequestListCreateView,
    VenueRequestRejectView,
    VenueViewSet,
)

router = SimpleRouter()
router.register("venues", VenueViewSet, basename="venue")

urlpatterns = [
    path("countries/", CountryListView.as_view(), name="country-list"),
    path(
        "venue-requests/",
        VenueRequestListCreateView.as_view(),
        name="venue-requests-list-create",
    ),
    path(
        "venue-requests/<uuid:request_id>/reject/",
        VenueRequestRejectView.as_view(),
        name="venue-request-reject",
    ),
    path(
        "venue-requests/<uuid:request_id>/fulfil/",
        VenueRequestFulfilView.as_view(),
        name="venue-request-fulfil",
    ),
    path(
        "venues/<uuid:venue_id>/layouts/",
        VenueLayoutListCreateView.as_view(),
        name="venue-layouts",
    ),
    path(
        "venues/<uuid:venue_id>/layouts/<uuid:layout_id>/",
        VenueLayoutDetailView.as_view(),
        name="venue-layout-detail",
    ),
] + router.urls
