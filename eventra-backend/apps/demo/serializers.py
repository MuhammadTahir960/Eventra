from rest_framework import serializers

from apps.common.constants import Roles
from apps.common.serializers import RejectUnknownFieldsMixin
from apps.users.serializers import captcha_token_field


class DemoSessionSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    role = serializers.ChoiceField(choices=Roles.choices)
    captcha_token = captcha_token_field()
