from rest_framework import serializers

from .models import AuditEntry


class AuditEntrySerializer(serializers.ModelSerializer):
    actor_name = serializers.CharField(source="actor.full_name", read_only=True)
    actor_username = serializers.CharField(source="actor.username", read_only=True)
    action_label = serializers.CharField(source="get_action_display", read_only=True)
    person_name = serializers.CharField(
        source="person.full_name", default="", read_only=True
    )
    target_name = serializers.SerializerMethodField()

    class Meta:
        model = AuditEntry
        fields = [
            "id",
            "created_at",
            "actor_name",
            "actor_username",
            "action",
            "action_label",
            "target_type",
            "target_id",
            "target_name",
            "person_name",
            "details",
        ]
        read_only_fields = fields

    def get_target_name(self, entry) -> str:
        if entry.target_type == AuditEntry.TargetType.USER and entry.person_id:
            return entry.person.full_name
        return entry.target_label
