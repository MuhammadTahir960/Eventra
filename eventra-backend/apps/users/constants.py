USERNAME_MAX_LENGTH = 30
USERNAME_PATTERN = r"^(?=.{3,30}\Z)[a-z0-9_]+(\.[a-z0-9_]+)*\Z"
USERNAME_RULE = (
    "Use 3 to 30 small letters, numbers, dots or underscores, with no dot at the "
    "start or end or next to another dot."
)
USERNAME_TAKEN = "That username is taken. Try another."
DELETED_USERNAME_PREFIX = "deleted."
RESERVED_USERNAMES = frozenset(
    {
        "admin",
        "administrator",
        "demo",
        "eventra",
        "help",
        "mod",
        "moderator",
        "null",
        "official",
        "owner",
        "root",
        "security",
        "staff",
        "superuser",
        "support",
        "system",
        "team",
        "undefined",
    }
)
