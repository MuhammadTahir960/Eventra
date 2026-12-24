from django.db import models
from django.db.models.functions import Lower

from apps.common.fields import ShrunkImageField
from apps.common.models import UUIDBaseModel

_LOGO_KWARGS = {
    "upload_to": "team_league_logos/",
    "blank": True,
    "max_side": 1024,
}


class Sport(UUIDBaseModel):
    name = models.CharField(max_length=100)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(Lower("name"), name="unique_sport_name_ci"),
        ]

    def __str__(self) -> str:
        return self.name


class League(UUIDBaseModel):
    sport = models.ForeignKey(Sport, on_delete=models.CASCADE, related_name="leagues")
    name = models.CharField(max_length=100)
    logo = ShrunkImageField(**_LOGO_KWARGS)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                Lower("name"), "sport", name="unique_league_name_per_sport_ci"
            ),
        ]
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.name} ({self.sport.name})"


class Team(UUIDBaseModel):
    sport = models.ForeignKey(Sport, on_delete=models.CASCADE, related_name="teams")
    name = models.CharField(max_length=100)
    logo = ShrunkImageField(**_LOGO_KWARGS)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                Lower("name"), "sport", name="unique_team_name_per_sport_ci"
            ),
        ]
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name
