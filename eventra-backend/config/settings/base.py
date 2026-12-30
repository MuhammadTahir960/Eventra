from datetime import timedelta
from pathlib import Path

import environ
from celery.schedules import crontab
from corsheaders.defaults import default_headers
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parents[2]
ROOT_DIR = Path(__file__).resolve().parents[3]

env = environ.Env(DEBUG=(bool, False))

# Absent in the web container, where Compose passes the variables instead
if (ROOT_DIR / ".env").exists():
    environ.Env.read_env(ROOT_DIR / ".env")

SECRET_KEY = env("SECRET_KEY")
DEBUG = env("DEBUG")

ALLOWED_HOSTS = env.list("ALLOWED_HOSTS", default=[])

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.postgres",
    "daphne",
    "channels",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "django_filters",
    "apps.users",
    "apps.venues",
    "apps.categories",
    "apps.events",
    "apps.sports",
    "apps.seating",
    "apps.bookings",
    "apps.tickets",
    "apps.payments",
    "apps.payouts",
    "apps.notifications",
    "apps.audit",
    "apps.dashboards",
    "apps.demo",
    "apps.common",
    "rest_framework_simplejwt.token_blacklist",
]

MIDDLEWARE = [
    "apps.common.middleware.RequestLogMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {"request_id": {"()": "apps.common.logs.RequestIdFilter"}},
    "formatters": {
        "line": {
            "()": "apps.common.logs.PrivateFormatter",
            "format": "{asctime} {levelname} {name} [{request_id}] {message}",
            "style": "{",
        },
        "message": {"()": "apps.common.logs.PrivateFormatter"},
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "filters": ["request_id"],
            "formatter": "line",
        },
    },
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {
        "django": {"level": "INFO"},
        "django.request": {"level": "ERROR"},
        "django.security": {"level": "CRITICAL"},
        "weasyprint.progress": {"level": "WARNING"},
        "fontTools": {"level": "WARNING"},
    },
}

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

ASGI_APPLICATION = "config.asgi.application"


DATABASES = {"default": env.db("DATABASE_URL")}
DATABASES["default"].setdefault("OPTIONS", {})["pool"] = {
    "min_size": 0,
    "max_size": 20,
    "timeout": 10,
}
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True


AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.CommonPasswordValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.NumericPasswordValidator",
    },
]
AUTH_USER_MODEL = "users.User"
PASSWORD_RESET_TIMEOUT = 60 * 60


LANGUAGE_CODE = "en-us"

TIME_ZONE = "UTC"

USE_I18N = True

USE_TZ = True


STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

MEDIA_URL = "media/"
MEDIA_ROOT = BASE_DIR / "mediafiles"

DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", default="noreply@eventra.local")
EMAIL_REPLY_TO = env("EMAIL_REPLY_TO", default="")

PAYOUT_ACCOUNT_KEY = env("PAYOUT_ACCOUNT_KEY", default="")

MAILERS = {
    "default": {
        "BACKEND": "django.core.mail.backends.smtp.EmailBackend",
        "OPTIONS": {
            "host": env("EMAIL_HOST", default=""),
            "port": env.int("EMAIL_PORT", default=587),
            "username": env("EMAIL_HOST_USER", default=""),
            "password": env("EMAIL_HOST_PASSWORD", default=""),
            "use_tls": env.bool("EMAIL_USE_TLS", default=True),
            "timeout": 10,
        },
    },
}

FRONTEND_URL = env("FRONTEND_URL", default="http://localhost:5173")

CORS_ALLOWED_ORIGINS = env.list("CORS_ALLOWED_ORIGINS", default=[])
CORS_ALLOW_HEADERS = (*default_headers, "if-match")


REDIS_URL = env("REDIS_URL", default="redis://localhost:6379/0")

CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {"hosts": [{"address": REDIS_URL, "socket_timeout": 10}]},
    }
}

CELERY_BROKER_URL = REDIS_URL
CELERY_TASK_IGNORE_RESULT = True
CELERY_WORKER_HIJACK_ROOT_LOGGER = False
CELERY_ACCEPT_CONTENT = ["json"]
CELERY_TASK_SERIALIZER = "json"
CELERY_TIMEZONE = TIME_ZONE
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_TASK_ROUTES = {
    "apps.payments.tasks.*": {"priority": 9},
    "apps.notifications.tasks.send_event_*": {"priority": 9},
    "apps.notifications.tasks.send_refund_email": {"priority": 9},
}
CELERY_BROKER_TRANSPORT_OPTIONS = {"queue_order_strategy": "priority"}
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_TASK_SOFT_TIME_LIMIT = 5 * 60
CELERY_TASK_TIME_LIMIT = 6 * 60

HEARTBEAT_URL = ""

DEMO_ENABLED = env.bool("DEMO_ENABLED", default=False)
DEMO_NIGHTLY_RESET = env.bool("DEMO_NIGHTLY_RESET", default=False)
DEMO_DATA_FILE = env("DEMO_DATA_FILE", default="")

CELERY_BEAT_SCHEDULE = {
    "heartbeat": {
        "task": "apps.common.tasks.heartbeat",
        "schedule": 300.0,
    },
    "complete-past-events": {
        "task": "apps.events.tasks.complete_past_events",
        "schedule": crontab(minute=0),
    },
    "release-expired-holds": {
        "task": "apps.seating.tasks.release_expired_holds",
        "schedule": 30.0,
    },
    "release-expired-bookings": {
        "task": "apps.bookings.tasks.release_expired_bookings",
        "schedule": 60.0,
    },
    "sweep-unrefunded-cancelled-events": {
        "task": "apps.payments.tasks.sweep_unrefunded_cancelled_events",
        "schedule": 300.0,
    },
    "requeue-stuck-payouts": {
        "task": "apps.payouts.tasks.requeue_stuck_payouts",
        "schedule": 300.0,
    },
    "send-event-reminders": {
        "task": "apps.notifications.tasks.send_event_reminders",
        "schedule": crontab(minute=15),
    },
    "flush-expired-tokens": {
        "task": "apps.users.tasks.flush_expired_tokens_task",
        "schedule": crontab(hour=3, minute=30),
    },
}
if DEMO_NIGHTLY_RESET:
    CELERY_BEAT_SCHEDULE["reset-demo"] = {
        "task": "apps.demo.tasks.reset_demo",
        "schedule": crontab(hour=3, minute=40),
    }

CACHES = {
    "default": {
        "BACKEND": "django_redis.cache.RedisCache",
        "LOCATION": REDIS_URL,
        "KEY_PREFIX": "eventra",
        "OPTIONS": {
            "CLIENT_CLASS": "django_redis.client.DefaultClient",
            "CONNECTION_POOL_CLASS": "redis.BlockingConnectionPool",
            "CONNECTION_POOL_KWARGS": {"max_connections": 50, "timeout": 10},
        },
    }
}


WS_CONNECT_RATE_LIMIT_PER_USER = env.int("WS_CONNECT_RATE_LIMIT_PER_USER", default=20)
WS_CONNECT_RATE_LIMIT_PER_IP = env.int("WS_CONNECT_RATE_LIMIT_PER_IP", default=30)
WS_CONNECT_RATE_LIMIT_WINDOW_SECONDS = 60


REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": [
        "apps.common.parsers.SafeJSONParser",
        "rest_framework.parsers.FormParser",
        "rest_framework.parsers.MultiPartParser",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ],
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.ScopedRateThrottle",
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ],
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "auth-login": "10/min",
        "auth-register": "5/hour",
        "auth-email-verification": "20/hour",
        "auth-password-reset": "5/hour",
        "auth-ws-tickets": "20/min",
        "auth-delete-account": "5/hour",
        "auth-demo-session": "10/day",
        "auth-change-password": "10/hour",
        "ticket-pdf": "30/min",
        "ticket-check-in": "120/min",
        "venue-request": "10/hour",
        "seat-hold": "60/min",
        "seat-list": "30/min",
        "checkout": "20/min",
        "booking-cancel": "10/hour",
        "event-create": "20/day",
        "event-postpone": "10/hour",
        "payout-account-number": "20/hour",
        "anon": "100/min",
        "user": "300/min",
    },
    "NUM_PROXIES": 1,
    "DEFAULT_PAGINATION_CLASS": "apps.common.pagination.LastPagePagination",
    "PAGE_SIZE": 50,
    "EXCEPTION_HANDLER": "apps.common.exceptions.api_exception_handler",
}


SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=15),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=7),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "CHECK_REVOKE_TOKEN": True,
    "SIGNING_KEY": env("JWT_SIGNING_KEY", default=SECRET_KEY),
}


TURNSTILE_SECRET_KEY = env(
    "TURNSTILE_SECRET_KEY", default="1x0000000000000000000000000000000AA"
)
TURNSTILE_HOSTNAME = ""


STRIPE_SECRET_KEY = env("STRIPE_SECRET_KEY")
STRIPE_PUBLISHABLE_KEY = env("STRIPE_PUBLISHABLE_KEY")
STRIPE_WEBHOOK_SECRET = env("STRIPE_WEBHOOK_SECRET")

if not STRIPE_SECRET_KEY.startswith("sk_test_"):
    raise ImproperlyConfigured(
        "STRIPE_SECRET_KEY must be a Stripe *test-mode* key (sk_test_...). "
        "This project never processes real payments by design."
    )
if not STRIPE_PUBLISHABLE_KEY.startswith("pk_test_"):
    raise ImproperlyConfigured(
        "STRIPE_PUBLISHABLE_KEY must be a Stripe *test-mode* key (pk_test_...)."
    )
