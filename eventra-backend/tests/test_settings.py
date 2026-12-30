import json
import textwrap

import pytest
from django.conf import settings

from config.celery import app as celery_app
from tests.helpers import PROD_ENV, run_with_settings

# ==================================================
# Production refuses to start with unsafe or missing config
# ==================================================

R2_CREDENTIALS = [
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
]


@pytest.mark.parametrize("missing_var", [*R2_CREDENTIALS, "R2_PUBLIC_DOMAIN"])
def test_prod_boot_fails_loud_naming_the_missing_r2_credential(missing_var):
    result = run_with_settings("config.settings.prod", {**PROD_ENV, missing_var: ""})
    assert result.returncode != 0, (
        "Expected boot to fail with an R2 credential missing, "
        f"but it succeeded.\nstdout: {result.stdout}\nstderr: {result.stderr}"
    )
    assert "ImproperlyConfigured" in result.stderr
    assert missing_var in result.stderr


def test_prod_boot_fails_loud_when_all_four_credentials_missing():
    result = run_with_settings(
        "config.settings.prod", {**PROD_ENV, **dict.fromkeys(R2_CREDENTIALS, "")}
    )
    assert result.returncode != 0
    assert "ImproperlyConfigured" in result.stderr
    for name in R2_CREDENTIALS:
        assert name in result.stderr


def test_prod_boots_cleanly_with_all_four_credentials_present():
    result = run_with_settings("config.settings.prod", PROD_ENV)
    assert result.returncode == 0, (
        "Expected a correctly-configured prod boot to succeed.\n"
        f"stderr: {result.stderr}"
    )


@pytest.mark.parametrize(
    "settings_module", ["config.settings.dev", "config.settings.test"]
)
def test_dev_and_test_boot_cleanly_with_zero_r2_env_vars(settings_module):
    no_r2 = dict.fromkeys([*R2_CREDENTIALS, "R2_PUBLIC_DOMAIN"], "")
    result = run_with_settings(settings_module, no_r2)
    assert result.returncode == 0, (
        f"Expected {settings_module} to boot with no R2 vars set.\n"
        f"stderr: {result.stderr}"
    )


@pytest.mark.parametrize(
    "bad_domain", ["https://media.example.com", "media.example.com/images"]
)
def test_prod_rejects_r2_public_domain_that_is_not_a_bare_hostname(bad_domain):
    result = run_with_settings(
        "config.settings.prod", {**PROD_ENV, "R2_PUBLIC_DOMAIN": bad_domain}
    )
    assert result.returncode != 0
    assert "R2_PUBLIC_DOMAIN" in result.stderr


@pytest.mark.parametrize(
    "override, message",
    [
        ({"CORS_ALLOWED_ORIGINS": ""}, "CORS_ALLOWED_ORIGINS"),
        ({"ALLOWED_HOSTS": ".example.com"}, "exact hostname"),
        ({"EMAIL_HOST": ""}, "EMAIL_HOST"),
        ({"DEFAULT_FROM_EMAIL": "noreply@eventra.local"}, "DEFAULT_FROM_EMAIL"),
        ({"DEFAULT_FROM_EMAIL": "Eventra"}, "DEFAULT_FROM_EMAIL"),
        ({"EMAIL_REPLY_TO": ""}, "EMAIL_REPLY_TO"),
        (
            {"DEFAULT_FROM_EMAIL": "Eventra <noreply@EVENTRA.LOCAL>"},
            "DEFAULT_FROM_EMAIL",
        ),
        ({"EMAIL_REPLY_TO": "help@"}, "EMAIL_REPLY_TO"),
        ({"PAYOUT_ACCOUNT_KEY": ""}, "PAYOUT_ACCOUNT_KEY"),
        ({"PAYOUT_ACCOUNT_KEY": "c2hvcnQ="}, "PAYOUT_ACCOUNT_KEY"),
        ({"PAYOUT_ACCOUNT_KEY": "A" * 86 + "=="}, "PAYOUT_ACCOUNT_KEY"),
        (
            {"EMAIL_REPLY_TO": "help@example.com\r\nBcc: x@example.com"},
            "EMAIL_REPLY_TO",
        ),
        ({"TURNSTILE_SECRET_KEY": ""}, "TURNSTILE_SECRET_KEY"),
        ({"STRIPE_WEBHOOK_SECRET": ""}, "STRIPE_WEBHOOK_SECRET"),
        ({"STRIPE_WEBHOOK_SECRET": "whsec_replace_me"}, "STRIPE_WEBHOOK_SECRET"),
        (
            {"TURNSTILE_SECRET_KEY": "1x0000000000000000000000000000000AA"},
            "TURNSTILE_SECRET_KEY",
        ),
        (
            {"REDIS_URL": "redis://localhost:6379/0"},
            "REDIS_URL must include a password",
        ),
        ({"SECRET_KEY": "change-me"}, "SECRET_KEY must be a long random value"),
        ({"SECRET_KEY": "django-insecure-" + "a1b2c3" * 9}, "SECRET_KEY must be"),
        ({"SECRET_KEY": "x" * 60}, "SECRET_KEY must be"),
        ({"JWT_SIGNING_KEY": "change-me-too"}, "JWT_SIGNING_KEY must be"),
        ({"FRONTEND_URL": "not-a-url"}, "FRONTEND_URL must be a full https"),
        ({"FRONTEND_URL": "//evil.example"}, "FRONTEND_URL must be a full https"),
        ({"FRONTEND_URL": "http://example.com"}, "FRONTEND_URL must be a full https"),
        ({"DEMO_ENABLED": "True"}, "DEMO_DATA_FILE"),
        ({"DEMO_NIGHTLY_RESET": "True", "DEMO_DATA_FILE": "no.json"}, "DEMO_DATA_FILE"),
    ],
)
def test_prod_refuses_to_boot_with_unsafe_settings(override, message):
    result = run_with_settings("config.settings.prod", {**PROD_ENV, **override})
    assert result.returncode != 0
    assert message in result.stderr


# ==================================================
# Every settings module refuses live Stripe keys
# ==================================================


@pytest.mark.parametrize(
    "secret_key,publishable_key,should_raise",
    [
        ("sk_live_abc123", "pk_test_abc123", True),
        ("sk_test_abc123", "pk_live_abc123", True),
        ("sk_live_abc123", "pk_live_abc123", True),
        ("sk_test_abc123", "pk_test_abc123", False),
    ],
)
def test_stripe_key_boundary_enforced_at_settings_load(
    secret_key, publishable_key, should_raise
):
    result = run_with_settings(
        "config.settings.dev",
        {"STRIPE_SECRET_KEY": secret_key, "STRIPE_PUBLISHABLE_KEY": publishable_key},
    )
    if should_raise:
        assert result.returncode != 0, (
            "Expected boot to fail on a live key, but it succeeded.\n"
            f"stdout: {result.stdout}\nstderr: {result.stderr}"
        )
        assert "ImproperlyConfigured" in result.stderr
        assert "test-mode" in result.stderr
    else:
        assert result.returncode == 0, (
            "Expected a correctly-configured test-mode pair to boot cleanly.\n"
            f"stderr: {result.stderr}"
        )


# ==================================================
# Production routing: health check, HTTPS redirect, private Hosts, JSON only
# ==================================================

SCRIPT = textwrap.dedent("""
    import django
    django.setup()
    from django.test import Client
    c = Client()
    r1 = c.get("/healthz/", HTTP_HOST="localhost")
    r3 = c.get("/events/", HTTP_HOST="example.com")
    # Private Hosts must NOT work on public paths.
    r4 = c.get("/events/", HTTP_HOST="localhost")
    r5 = c.get("/events/", HTTP_HOST="web:8000")
    # A browser asking for HTML still gets JSON: production has no browsable API
    r6 = c.get("/categories/", HTTP_HOST="example.com", secure=True,
               HTTP_ACCEPT="text/html")
    print(r1.status_code, r3.status_code, r4.status_code, r5.status_code,
          r6["Content-Type"].split(";")[0])
    """)


def test_healthz_is_not_redirected_public_paths_are_and_only_json_is_served():
    result = run_with_settings("config.settings.prod", PROD_ENV, code=SCRIPT)
    assert result.returncode == 0, result.stderr
    healthz, public, localhost_public, web_public, html_ask = result.stdout.split()[-5:]
    assert healthz == "200"
    assert public == "301"
    assert localhost_public == "400"
    assert web_public == "400"
    assert html_ask == "application/json"


def test_production_settings_pass_djangos_deployment_checks():
    code = (
        "import django; django.setup(); "
        "from django.core.management import call_command; "
        "call_command('check', deploy=True, fail_level='WARNING')"
    )
    result = run_with_settings("config.settings.prod", PROD_ENV, code=code)
    assert result.returncode == 0, result.stderr


def test_production_sends_mail_over_smtp_with_the_email_env_variables():
    code = (
        "import django; django.setup(); "
        "from django.core.mail import mailers; m = mailers.default; "
        "print(type(m).__module__, m.host, m.port, m.username, m.use_tls, m.timeout)"
    )
    env = {**PROD_ENV, "EMAIL_PORT": "2525", "EMAIL_HOST_USER": "mailer"}
    result = run_with_settings("config.settings.prod", env, code=code)
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == [
        "django.core.mail.backends.smtp",
        "smtp.example.com",
        "2525",
        "mailer",
        "True",
        "10",
    ]


def test_production_uploads_may_be_kept_by_browsers_for_good():
    code = (
        "import django; django.setup(); "
        "from django.core.files.storage import default_storage as s; "
        "print(s.get_object_parameters('events/a.webp')['CacheControl'], "
        "s.file_overwrite)"
    )
    result = run_with_settings("config.settings.prod", PROD_ENV, code=code)
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == [
        "public,",
        "max-age=31536000,",
        "immutable",
        "False",
    ]


def test_production_gives_up_on_storage_that_does_not_answer():
    code = (
        "import django; django.setup(); "
        "from django.core.files.storage import default_storage as s; "
        "c = s.connection.meta.client.meta.config; "
        "print(c.connect_timeout, c.read_timeout, c.retries['total_max_attempts'], "
        "c.s3['addressing_style'])"
    )
    result = run_with_settings("config.settings.prod", PROD_ENV, code=code)
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["5", "5", "2", "path"]


def test_every_task_in_the_beat_schedule_is_a_registered_celery_task():
    celery_app.loader.import_default_modules()
    scheduled = {entry["task"] for entry in settings.CELERY_BEAT_SCHEDULE.values()}
    assert scheduled - set(celery_app.tasks) == set()


def test_only_event_wide_tasks_wait_behind_the_others():
    celery_app.loader.import_default_modules()
    waiting = {
        name.rsplit(".", 1)[-1]
        for name in celery_app.tasks
        if celery_app.amqp.router.route({}, name).get("priority")
    }
    assert waiting == {
        "process_refund_task",
        "refund_event_bookings_task",
        "retry_event_refunds_task",
        "send_event_cancelled_email",
        "send_event_postponed_email",
        "send_event_reminders",
        "send_event_running_late_email",
        "send_event_updated_email",
        "send_refund_email",
        "sweep_unrefunded_cancelled_events",
    }


# ==================================================
# Monitoring: what leaves the server, and that it is off by default
# ==================================================

CRASH_SCRIPT = textwrap.dedent("""
    import json, logging
    from types import SimpleNamespace
    import django
    django.setup()
    import sentry_sdk
    from django.test import Client
    from apps.users import views

    reports, lines = [], []
    sentry_sdk.get_client().transport.capture_envelope = (
        lambda envelope: reports.append(envelope.get_event())
    )
    handler = logging.getLogger().handlers[1]
    handler.uploader = lambda batch: (
        lines.extend(batch) or SimpleNamespace(status_code=202)
    )

    def crash(self, request):
        assert request.data["password"]
        raise RuntimeError("boom for bob@example.com")

    views.LoginView.post = crash
    # Refused before it gets that far: a stranger must not be able to cause emails
    refused = Client(raise_request_exception=False).post(
        "/auth/login/", {f"field{n}": "x" for n in range(1500)},
        HTTP_HOST="example.com", secure=True,
    )
    response = Client(raise_request_exception=False).post(
        "/auth/login/?note=private-query",
        {"email": "bob@example.com", "password": "private-password"},
        content_type="application/json", HTTP_HOST="example.com", secure=True,
        HTTP_X_REQUEST_ID="request-1", HTTP_COOKIE="c=private-cookie",
    )
    handler.flush()
    print(json.dumps([refused.status_code, response.status_code, reports, lines], default=str))
    """)

MONITORING_ENV = {
    "SENTRY_DSN": "https://key@errors.example.com/1",
    "BETTERSTACK_LOGS_TOKEN": "token",
    "BETTERSTACK_LOGS_HOST": "logs.example.com",
    "HEARTBEAT_URL": "https://uptime.example.com/heartbeat",
}


def test_a_crash_is_reported_and_logged_without_personal_data():
    result = run_with_settings(
        "config.settings.prod", {**PROD_ENV, **MONITORING_ENV}, code=CRASH_SCRIPT
    )
    assert result.returncode == 0, result.stderr
    sent = result.stdout.splitlines()[-1]
    refused, crashed, reports, lines = json.loads(sent)

    assert (refused, crashed) == (400, 500)
    [report] = reports
    assert report["exception"]["values"][-1]["value"] == "boom for [email]"
    assert report["tags"]["request_id"] == "request-1"
    [line] = lines
    assert line["request_id"] == "request-1"
    assert "boom for [email]" in line["message"]
    assert "bob@example.com" not in sent
    assert "private-" not in sent
    assert "ERROR django.request [request-1]" in result.stderr
    assert "boom for [email]" in result.stderr


def test_monitoring_is_off_without_its_settings():
    code = (
        "import django; django.setup(); import logging, sentry_sdk; "
        "print(sentry_sdk.is_initialized(), len(logging.getLogger().handlers))"
    )
    off = dict.fromkeys(MONITORING_ENV, "")
    result = run_with_settings("config.settings.prod", {**PROD_ENV, **off}, code=code)
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["False", "1"]


def test_only_production_sends_heartbeats():
    code = "from django.conf import settings; print(settings.HEARTBEAT_URL or 'off')"
    urls = [
        run_with_settings(module, {**PROD_ENV, **MONITORING_ENV}, code=code)
        for module in ("config.settings.dev", "config.settings.prod")
    ]
    assert [r.stdout.strip() for r in urls] == ["off", MONITORING_ENV["HEARTBEAT_URL"]]


@pytest.mark.parametrize("on", ["True", "False"])
def test_the_nightly_reset_is_scheduled_only_when_its_setting_is_on(on):
    code = (
        "import django; django.setup()\n"
        "from django.conf import settings\n"
        "print('reset-demo' in settings.CELERY_BEAT_SCHEDULE, settings.DEMO_ENABLED)"
    )
    env = {"DEMO_NIGHTLY_RESET": on, "DEMO_ENABLED": ""}
    result = run_with_settings("config.settings.test", env, code=code)
    assert result.stdout.split() == [on, "False"], result.stderr
