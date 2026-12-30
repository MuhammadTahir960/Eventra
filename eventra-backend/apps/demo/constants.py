from datetime import timedelta

from apps.users.models import User

MAX_DEMO_ACCOUNTS_PER_DAY = 100
DAY_SECONDS = 24 * 60 * 60

FIRST_NAMES = (
    ("Adam", User.Gender.MALE),
    ("Aisha", User.Gender.FEMALE),
    ("Amelia", User.Gender.FEMALE),
    ("Bilal", User.Gender.MALE),
    ("Carlos", User.Gender.MALE),
    ("Clara", User.Gender.FEMALE),
    ("Dana", User.Gender.FEMALE),
    ("Daniel", User.Gender.MALE),
    ("Elena", User.Gender.FEMALE),
    ("Emre", User.Gender.MALE),
    ("Fatima", User.Gender.FEMALE),
    ("Felix", User.Gender.MALE),
    ("Grace", User.Gender.FEMALE),
    ("Hugo", User.Gender.MALE),
    ("Imran", User.Gender.MALE),
    ("Ines", User.Gender.FEMALE),
    ("Jonas", User.Gender.MALE),
    ("Laila", User.Gender.FEMALE),
    ("Leo", User.Gender.MALE),
    ("Maya", User.Gender.FEMALE),
    ("Nadia", User.Gender.FEMALE),
    ("Oscar", User.Gender.MALE),
    ("Priya", User.Gender.FEMALE),
    ("Sofia", User.Gender.FEMALE),
)
LAST_NAMES = (
    "Ahmed",
    "Bennett",
    "Castillo",
    "Demir",
    "Ellis",
    "Fischer",
    "Hughes",
    "Iqbal",
    "Jensen",
    "Khan",
    "Lindqvist",
    "Malik",
    "Moreau",
    "Novak",
    "Okafor",
    "Patel",
    "Reed",
    "Rossi",
    "Santos",
    "Turner",
    "Walker",
    "Yilmaz",
)
PAYOUT_PROVIDER = "Northwind Pay"

DAYS_AHEAD_WHILE_SELLING = 2
BOOKED_BEFORE_START = timedelta(days=3)

SAMPLE_CARD = "pm_card_visa"

UPLOAD_MIN_AGE = timedelta(hours=1)
RESET_LOCK_ATTEMPTS = 300
RESET_LOCK_PAUSE_SECONDS = 0.1
