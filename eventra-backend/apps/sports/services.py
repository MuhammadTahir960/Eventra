from django.db.models import Q

from apps.common.exceptions import ConflictError
from apps.events.models import Event

from .models import League, Sport, Team


class SportInUseError(ConflictError):
    pass


class LeagueInUseError(ConflictError):
    pass


class TeamInUseError(ConflictError):
    pass


class LeagueSportReassignmentBlockedError(ConflictError):
    pass


class TeamSportReassignmentBlockedError(ConflictError):
    pass


def ensure_sport_deletable(sport: Sport) -> None:
    blocking = Event.all_objects.filter(
        Q(league__sport=sport) | Q(home_team__sport=sport) | Q(away_team__sport=sport)
    )
    if blocking.exists():
        raise SportInUseError(
            "Cannot delete: one or more events reference a league or team "
            "under this sport."
        )


def _league_events(league: League):
    return Event.all_objects.filter(league=league)


def _team_events(team: Team):
    return Event.all_objects.filter(Q(home_team=team) | Q(away_team=team))


def ensure_league_deletable(league: League) -> None:
    if _league_events(league).exists():
        raise LeagueInUseError(
            "Cannot delete: one or more events reference this league."
        )


def ensure_team_deletable(team: Team) -> None:
    if _team_events(team).exists():
        raise TeamInUseError("Cannot delete: one or more events reference this team.")


def ensure_league_sport_reassignable(league: League, new_sport: Sport) -> None:
    if league.sport_id == new_sport.id:
        return

    if _league_events(league).exists():
        raise LeagueSportReassignmentBlockedError(
            "Cannot change sport: one or more events reference this league."
        )


def ensure_team_sport_reassignable(team: Team, new_sport: Sport) -> None:
    if team.sport_id == new_sport.id:
        return

    if _team_events(team).exists():
        raise TeamSportReassignmentBlockedError(
            "Cannot change sport: one or more events reference this team."
        )
