import json

import pytest

ROWS = {
    "id": "s0",
    "kind": "rows",
    "shape": "grid",
    "name": "Hall",
    "rows": [["A", 10], ["B", 10]],
    "x": 0,
    "y": 0,
    "rot": 0,
    "rowGap": 16,
    "seatGap": 14,
}


def user(username, role, **fields):
    first, last = username.split(".")
    return {
        "email": f"{username}@demo.invalid",
        "username": username,
        "first_name": first.title(),
        "last_name": last.title(),
        "gender": "female",
        "role": role,
        **fields,
    }


def event(title, status="approved", days=20, price="0.00", **fields):
    return {
        "title": title,
        "description": "About it.",
        "category": "Workshops",
        "venue": "Small Hall",
        "organizer": "omar.siddiqui",
        "start_in_days": days,
        "start_hour": 18,
        "hours": 2,
        "tiers": {"Entry": [price, ["Hall"]]},
        "status": status,
        **fields,
    }


def sample_data() -> dict:
    account = {"method": "wallet", "provider": "Test Pay"}
    return {
        "moderator": "ada.whitfield",
        "categories": [
            {
                "name": "Workshops",
                "slug": "workshops",
                "icon": "tools",
                "ticket_picture": "ticket_pictures/workshops.jpg",
            }
        ],
        "users": [
            user("ada.whitfield", "admin"),
            user("omar.siddiqui", "organizer", payout_account=account),
            user("hannah.price", "attendee"),
        ],
        "venues": [
            {
                "venue": {
                    "name": "Small Hall",
                    "city": "Leeds",
                    "address": "1 Mill Lane",
                    "country": "GB",
                    "time_zone": "Europe/London",
                    "capacity": 40,
                },
                "layouts": [{"name": "Standard", "layout": {"elements": [ROWS]}}],
            }
        ],
        "sports": [{"name": "Football", "leagues": ["League"], "teams": ["A", "B"]}],
        "partners": [{"name": "The League", "payout_account": account}],
        "events": [
            event("Open Day"),
            event("Moved Day", postponed_by_days=7),
            event("Sold Show", price="10.00", sales=[["hannah.price", "Hall", 2]]),
            event(
                "A vs B",
                organizer="ada.whitfield",
                league="League",
                home_team="A",
                away_team="B",
                partner="The League",
            ),
        ],
        "starters": {
            "attendee": [["Open Day", ["Hall"], 1], ["Moved Day", ["Hall"], 1]],
            "organizer": [
                event("Live"),
                event("Waiting", "pending_approval"),
                event("Back", "rejected", reason="Too long."),
                event("Off", "cancelled"),
                event(
                    "Done", "completed", -6, "9.00", sales=[["hannah.price", "Hall", 3]]
                ),
            ],
            "admin": [
                event("Check 1", "pending_approval"),
                event("Check 2", "pending_approval"),
            ],
        },
    }


@pytest.fixture
def sample_file(settings, tmp_path):
    path = tmp_path / "data.json"
    path.write_text(json.dumps(sample_data()))
    settings.DEMO_DATA_FILE = str(path)
    return path
