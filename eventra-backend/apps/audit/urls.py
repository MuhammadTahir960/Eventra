from django.urls import path

from .views import AdminAuditLogView

urlpatterns = [
    path("admin/audit-log/", AdminAuditLogView.as_view(), name="admin-audit-log"),
]
