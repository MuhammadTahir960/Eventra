import pytest

from apps.events.factories import EventFactory
from apps.events.models import Event
from apps.sports.services import (
    LeagueSportReassignmentBlockedError,
    TeamSportReassignmentBlockedError,
    ensure_league_sport_reassignable,
    ensure_team_sport_reassignable,
)

from ..factories import LeagueFactory, SportFactory, TeamFactory

pytestmark = pytest.mark.django_db


# ==================================================
# ensure_league_sport_reassignable
# ==================================================


def test_league_reassignment_allowed_when_unreferenced():
    league = LeagueFactory()
    new_sport = SportFactory()
    ensure_league_sport_reassignable(league, new_sport)


def test_league_reassignment_blocked_when_referenced_by_event():
    league = LeagueFactory()
    EventFactory(event_type=Event.EventType.SPORTS_MATCH, league=league)
    new_sport = SportFactory()
    with pytest.raises(LeagueSportReassignmentBlockedError):
        ensure_league_sport_reassignable(league, new_sport)


def test_league_reassignment_to_same_sport_is_a_noop_even_when_referenced():
    league = LeagueFactory()
    EventFactory(event_type=Event.EventType.SPORTS_MATCH, league=league)
    ensure_league_sport_reassignable(league, league.sport)


# ==================================================
# ensure_team_sport_reassignable
# ==================================================


def test_team_reassignment_allowed_when_unreferenced():
    team = TeamFactory()
    new_sport = SportFactory()
    ensure_team_sport_reassignable(team, new_sport)


@pytest.mark.parametrize("side", ["home", "away"])
def test_team_reassignment_blocked_when_the_team_is_in_a_match(side):
    sport = SportFactory()
    teams = {"home": TeamFactory(sport=sport), "away": TeamFactory(sport=sport)}
    EventFactory(
        event_type=Event.EventType.SPORTS_MATCH,
        home_team=teams["home"],
        away_team=teams["away"],
    )
    with pytest.raises(TeamSportReassignmentBlockedError):
        ensure_team_sport_reassignable(teams[side], SportFactory())


def test_team_reassignment_to_same_sport_is_a_noop_even_when_referenced():
    sport = SportFactory()
    home = TeamFactory(sport=sport)
    away = TeamFactory(sport=sport)
    EventFactory(
        event_type=Event.EventType.SPORTS_MATCH, home_team=home, away_team=away
    )
    ensure_team_sport_reassignable(home, sport)
