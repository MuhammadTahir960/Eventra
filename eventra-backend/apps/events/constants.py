from .models import Event

PUBLIC_STATUSES = [Event.Status.APPROVED, Event.Status.COMPLETED]

REVIEW_STATUSES = [Event.Status.PENDING_APPROVAL, Event.Status.REJECTED]

UNFINISHED_STATUSES = [Event.Status.APPROVED, *REVIEW_STATUSES]

TERMINAL_STATUSES = (Event.Status.CANCELLED, Event.Status.COMPLETED)

SCHEDULABLE_STATUSES = (Event.Status.APPROVED, Event.Status.PENDING_APPROVAL)

EVENT_RELATED = ("venue", "category", "organizer", "league", "home_team", "away_team")

FIXED_ONCE_SEATED = ("event_type", "league", "home_team", "away_team", "payee_partner")

SENSITIVE_EVENT_FIELDS = frozenset(
    {
        "title",
        "photo",
        "venue",
        "layout_snapshot",
        "category",
        "start_datetime",
        "end_datetime",
    }
)

COMPLETE_PAST_EVENTS_BUFFER_HOURS = 2

MAX_EVENT_LENGTH_DAYS = 14

MAX_TICKET_TIERS = 8

MAX_EVENT_LEAD_DAYS = 730

ORGANIZER_MIN_NOTICE_HOURS = 24

RUNNING_LATE_OPENS_HOURS = 24

WALL_CLOCK_FORMATS = ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S"]
