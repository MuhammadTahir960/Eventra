from decimal import Decimal

PLATFORM_FEE_PERCENTAGE = Decimal("0.10")

PAYOUT_WAIT_HOURS = 24

PAYOUT_STUCK_AFTER_MINUTES = 10

PAYEE_RELATED = ("organizer__payout_account", "payee_partner__payout_account")

SALES_RELATED = ("venue", "organizer", "payee_partner", "payout")
