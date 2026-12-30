from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.contrib.staticfiles.urls import staticfiles_urlpatterns
from django.urls import include, path

urlpatterns = [
    path("django-admin/", admin.site.urls),
    path("", include("apps.common.urls")),
    path("", include("apps.users.urls")),
    path("", include("apps.venues.urls")),
    path("", include("apps.categories.urls")),
    path("", include("apps.sports.urls")),
    path("", include("apps.events.urls")),
    path("", include("apps.bookings.urls")),
    path("", include("apps.payments.urls")),
    path("", include("apps.tickets.urls")),
    path("", include("apps.payouts.urls")),
    path("", include("apps.dashboards.urls")),
    path("", include("apps.audit.urls")),
    path("", include("apps.demo.urls")),
]

if settings.DEBUG:
    urlpatterns += staticfiles_urlpatterns()
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
