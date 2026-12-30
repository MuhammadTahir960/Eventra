import base64
import logging
from email.utils import parseaddr
from urllib.parse import urlparse

import sentry_sdk
from botocore.config import Config
from django.core.exceptions import ImproperlyConfigured
from sentry_sdk.integrations.logging import LoggingIntegration

from apps.common.logs import prepare_error_report

from .base import *

DEBUG = False

if not ALLOWED_HOSTS:
    raise ImproperlyConfigured("ALLOWED_HOSTS must be set explicitly in production.")

_CANONICAL_HOST = next((h for h in ALLOWED_HOSTS if not h.startswith((".", "*"))), None)
if _CANONICAL_HOST is None:
    raise ImproperlyConfigured(
        "ALLOWED_HOSTS must contain at least one exact hostname in production."
    )
MIDDLEWARE = ["apps.common.middleware.InternalHostMiddleware", *MIDDLEWARE]
INTERNAL_CANONICAL_HOST = _CANONICAL_HOST
SECURE_REDIRECT_EXEMPT = [r"^healthz/$"]

for _name, _key in (
    ("SECRET_KEY", SECRET_KEY),
    ("JWT_SIGNING_KEY", SIMPLE_JWT["SIGNING_KEY"]),
):
    if (
        len(_key) < 50
        or len(set(_key)) < 5
        or _key.startswith(("change-me", "django-insecure-"))
    ):
        raise ImproperlyConfigured(
            f"{_name} must be a long random value in production "
            "(python -c 'import secrets; print(secrets.token_urlsafe(64))')."
        )

if not urlparse(REDIS_URL).password:
    raise ImproperlyConfigured("REDIS_URL must include a password in production.")

if not TURNSTILE_SECRET_KEY or TURNSTILE_SECRET_KEY.startswith(
    ("1x0000", "2x0000", "3x0000")
):
    raise ImproperlyConfigured("TURNSTILE_SECRET_KEY must be a real key in production.")

if STRIPE_WEBHOOK_SECRET in ("", "whsec_replace_me"):
    raise ImproperlyConfigured(
        "STRIPE_WEBHOOK_SECRET must be the webhook's own secret in production."
    )

_frontend_url = urlparse(FRONTEND_URL)
if _frontend_url.scheme != "https" or not _frontend_url.hostname:
    raise ImproperlyConfigured(
        "FRONTEND_URL must be a full https:// URL in production."
    )
TURNSTILE_HOSTNAME = _frontend_url.hostname

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = True

SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True

SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True

CSRF_TRUSTED_ORIGINS = env.list("CSRF_TRUSTED_ORIGINS", default=[])
if not CSRF_TRUSTED_ORIGINS:
    raise ImproperlyConfigured(
        "CSRF_TRUSTED_ORIGINS must be set explicitly in production."
    )

if not CORS_ALLOWED_ORIGINS:
    raise ImproperlyConfigured(
        "CORS_ALLOWED_ORIGINS must be set explicitly in production "
        "(it also gates WebSocket origins)."
    )

if not MAILERS["default"]["OPTIONS"]["host"]:
    raise ImproperlyConfigured("EMAIL_HOST must be set in production.")


def _email_domain(value: str) -> str:
    local, _, domain = parseaddr(value)[1].rpartition("@")
    return domain.lower() if local and "." in domain and value.isprintable() else ""


if _email_domain(DEFAULT_FROM_EMAIL) in ("", "eventra.local"):
    raise ImproperlyConfigured(
        "DEFAULT_FROM_EMAIL must be a real sender on your domain in production "
        "(for example: Eventra <hello@yourdomain>)."
    )

if not _email_domain(EMAIL_REPLY_TO):
    raise ImproperlyConfigured("EMAIL_REPLY_TO must be set in production.")

try:
    _payout_key = base64.urlsafe_b64decode(PAYOUT_ACCOUNT_KEY)
except ValueError:
    _payout_key = b""
if len(_payout_key) != 64 or not any(_payout_key):
    raise ImproperlyConfigured(
        "PAYOUT_ACCOUNT_KEY must be 64 random bytes in URL-safe base64 in production."
    )

if (DEMO_ENABLED or DEMO_NIGHTLY_RESET) and not (
    DEMO_DATA_FILE and (BASE_DIR / DEMO_DATA_FILE).is_file()
):
    raise ImproperlyConfigured(
        "DEMO_DATA_FILE must be the sample data file when the demo is on."
    )

INSTALLED_APPS = [*INSTALLED_APPS, "storages"]

R2_ACCOUNT_ID = env("R2_ACCOUNT_ID", default="")
R2_ACCESS_KEY_ID = env("R2_ACCESS_KEY_ID", default="")
R2_SECRET_ACCESS_KEY = env("R2_SECRET_ACCESS_KEY", default="")
R2_BUCKET_NAME = env("R2_BUCKET_NAME", default="")
R2_PUBLIC_DOMAIN = env("R2_PUBLIC_DOMAIN", default="")

_missing_r2_vars = [
    name
    for name, value in {
        "R2_ACCOUNT_ID": R2_ACCOUNT_ID,
        "R2_ACCESS_KEY_ID": R2_ACCESS_KEY_ID,
        "R2_SECRET_ACCESS_KEY": R2_SECRET_ACCESS_KEY,
        "R2_BUCKET_NAME": R2_BUCKET_NAME,
        "R2_PUBLIC_DOMAIN": R2_PUBLIC_DOMAIN,
    }.items()
    if not value
]
if _missing_r2_vars:
    raise ImproperlyConfigured(
        "Missing required Cloudflare R2 credential(s) in production: "
        f"{', '.join(_missing_r2_vars)}."
    )

if "://" in R2_PUBLIC_DOMAIN or "/" in R2_PUBLIC_DOMAIN:
    raise ImproperlyConfigured(
        "R2_PUBLIC_DOMAIN must be a bare hostname such as media.example.com, "
        "without a scheme or path."
    )

AWS_ACCESS_KEY_ID = R2_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY = R2_SECRET_ACCESS_KEY
AWS_STORAGE_BUCKET_NAME = R2_BUCKET_NAME
AWS_S3_ENDPOINT_URL = f"https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
AWS_S3_CUSTOM_DOMAIN = R2_PUBLIC_DOMAIN
AWS_S3_REGION_NAME = "auto"
AWS_DEFAULT_ACL = None
AWS_QUERYSTRING_AUTH = False
AWS_S3_FILE_OVERWRITE = False
AWS_S3_OBJECT_PARAMETERS = {"CacheControl": "public, max-age=31536000, immutable"}
AWS_S3_CLIENT_CONFIG = Config(
    s3={"addressing_style": "path"},
    connect_timeout=5,
    read_timeout=5,
    retries={"total_max_attempts": 2},
)

STORAGES = {
    "default": {"BACKEND": "storages.backends.s3boto3.S3Boto3Storage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}

HEARTBEAT_URL = env("HEARTBEAT_URL", default="")

BETTERSTACK_LOGS_TOKEN = env("BETTERSTACK_LOGS_TOKEN", default="")
if BETTERSTACK_LOGS_TOKEN:
    LOGGING["handlers"]["better_stack"] = {
        "class": "logtail.LogtailHandler",
        "source_token": BETTERSTACK_LOGS_TOKEN,
        "host": env("BETTERSTACK_LOGS_HOST"),
        "level": "WARNING",
        "filters": ["request_id"],
        "formatter": "message",
    }
    LOGGING["root"]["handlers"].append("better_stack")

SENTRY_DSN = env("SENTRY_DSN", default="")
if SENTRY_DSN:
    sentry_sdk.init(
        dsn=SENTRY_DSN,
        before_send=prepare_error_report,
        auto_session_tracking=False,
        integrations=[LoggingIntegration(level=None, event_level=logging.ERROR)],
        data_collection={
            "user_info": False,
            "cookies": {"mode": "off"},
            "http_headers": {"request": {"mode": "off"}},
            "http_bodies": [],
            "url_query_params": {"mode": "off"},
            "database_query_data": False,
            "queues": False,
            "stack_frame_variables": False,
        },
    )
