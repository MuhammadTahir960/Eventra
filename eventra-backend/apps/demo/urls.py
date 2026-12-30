from django.urls import path

from .views import DemoSessionView

urlpatterns = [
    path("auth/demo-sessions/", DemoSessionView.as_view(), name="demo-sessions"),
]
