from django.urls import path

from .views import (
    AccountDeletionView,
    AdminUserListView,
    LoginView,
    LogoutView,
    MeView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    PasswordView,
    RegisterView,
    SafeTokenRefreshView,
    VerifyEmailView,
    WsTicketView,
)

urlpatterns = [
    path("auth/register/", RegisterView.as_view(), name="register"),
    path(
        "auth/email-verifications/",
        VerifyEmailView.as_view(),
        name="email-verifications",
    ),
    path("auth/login/", LoginView.as_view(), name="login"),
    path("auth/refresh/", SafeTokenRefreshView.as_view(), name="token_refresh"),
    path("auth/logout/", LogoutView.as_view(), name="logout"),
    path("auth/me/", MeView.as_view(), name="me"),
    path("auth/me/password/", PasswordView.as_view(), name="password"),
    path("auth/me/deletion/", AccountDeletionView.as_view(), name="account-deletion"),
    path(
        "auth/password-reset/",
        PasswordResetRequestView.as_view(),
        name="password-reset-request",
    ),
    path(
        "auth/password-reset/confirm/",
        PasswordResetConfirmView.as_view(),
        name="password-reset-confirm",
    ),
    path("auth/ws-tickets/", WsTicketView.as_view(), name="ws-tickets"),
    path("admin/users/", AdminUserListView.as_view(), name="admin-users-list"),
]
