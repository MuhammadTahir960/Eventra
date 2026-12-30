from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from rest_framework import serializers
from rest_framework.validators import UniqueValidator
from rest_framework_simplejwt.exceptions import AuthenticationFailed, TokenError
from rest_framework_simplejwt.serializers import (
    TokenObtainPairSerializer,
    TokenRefreshSerializer,
)
from rest_framework_simplejwt.tokens import RefreshToken

from apps.common.constants import Roles
from apps.common.serializers import (
    IntegrityErrorHandlingMixin,
    RejectUnknownFieldsMixin,
    StrictCharField,
)
from apps.notifications.emails import reaches_nobody
from apps.payouts.serializers import NewPayoutAccountSerializer, PayoutAccountSerializer

from .constants import USERNAME_MAX_LENGTH, USERNAME_TAKEN
from .models import User
from .validators import validate_username

TOKEN_MAX_LENGTH = 1024


class UsernameField(StrictCharField):
    def __init__(self, **kwargs):
        super().__init__(max_length=USERNAME_MAX_LENGTH, **kwargs)
        self.validators.insert(0, validate_username)

    def to_internal_value(self, data):
        return super().to_internal_value(data).lower()


def captcha_token_field():
    return serializers.CharField(
        write_only=True, required=False, allow_blank=True, max_length=2048
    )


class RegisterSerializer(RejectUnknownFieldsMixin, serializers.ModelSerializer):
    username = UsernameField()
    password = serializers.CharField(write_only=True, max_length=128)
    captcha_token = captcha_token_field()
    gender = serializers.ChoiceField(
        choices=User.Gender.choices,
        required=True,
        allow_blank=False,
        allow_null=False,
    )
    role = serializers.ChoiceField(
        choices=[
            (Roles.ATTENDEE, Roles.ATTENDEE.label),
            (Roles.ORGANIZER, Roles.ORGANIZER.label),
        ],
        required=True,
    )
    payout_account = NewPayoutAccountSerializer(required=False)

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "username",
            "password",
            "first_name",
            "last_name",
            "gender",
            "role",
            "captcha_token",
            "payout_account",
        ]
        read_only_fields = ["id"]
        extra_kwargs = {"email": {"validators": []}}

    def validate_email(self, value):
        email = value.strip().lower()
        if reaches_nobody(email):
            raise serializers.ValidationError("Enter a valid email address.")
        return email

    def validate(self, attrs):
        temp_user = User(
            email=attrs.get("email"),
            username=attrs.get("username"),
            first_name=attrs.get("first_name"),
            last_name=attrs.get("last_name"),
        )
        validate_password(attrs["password"], user=temp_user)
        is_organizer = attrs.get("role") == Roles.ORGANIZER
        if is_organizer and not attrs.get("payout_account"):
            raise serializers.ValidationError(
                {"payout_account": "Organizers need payout details to sign up."}
            )
        if not is_organizer and "payout_account" in attrs:
            raise serializers.ValidationError(
                {"payout_account": "Only organizers have payout details."}
            )
        return attrs

    def create(self, validated_data):
        validated_data.pop("captcha_token", None)
        return User.objects.create_user(**validated_data)


class ActiveUserTokenObtainPairSerializer(
    RejectUnknownFieldsMixin, TokenObtainPairSerializer
):
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token["role"] = user.role
        return token

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["password"].max_length = 128

    def validate(self, attrs):
        email = attrs.get(self.username_field, "").strip()
        password = attrs.get("password")

        user = User.objects.filter(email__iexact=email).first()

        if user is None:
            User().set_password(password)

        if user is None or not user.check_password(password):
            raise AuthenticationFailed(
                "No active account found with the given credentials"
            )

        if not user.is_active:
            raise AuthenticationFailed(
                "Account is not active. Please verify your email."
            )

        self.user = user
        return {**token_pair(user), "role": user.role}


def token_pair(user) -> dict[str, str]:
    refresh = ActiveUserTokenObtainPairSerializer.get_token(user)
    return {"access": str(refresh.access_token), "refresh": str(refresh)}


class LogoutSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    refresh = serializers.CharField(max_length=TOKEN_MAX_LENGTH)

    def save(self, **kwargs):
        try:
            token = RefreshToken(self.validated_data["refresh"])
        except TokenError as exc:
            raise serializers.ValidationError({"refresh": str(exc)}) from exc

        request = self.context.get("request")
        if request is not None and str(token.get("user_id")) != str(request.user.id):
            raise serializers.ValidationError(
                {"refresh": "This token does not belong to the current user."}
            )

        try:
            token.blacklist()
        except TokenError as exc:
            raise serializers.ValidationError({"refresh": str(exc)}) from exc


class DeleteAccountSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    password = serializers.CharField(write_only=True, max_length=128)


class ChangePasswordSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    current_password = serializers.CharField(write_only=True, max_length=128)
    new_password = serializers.CharField(write_only=True, max_length=128)

    def validate_new_password(self, value):
        validate_password(value, user=self.context["request"].user)
        return value


class EmailVerificationSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    token = serializers.CharField(max_length=TOKEN_MAX_LENGTH)


class PasswordResetRequestSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    email = serializers.EmailField()


class PasswordResetConfirmSerializer(RejectUnknownFieldsMixin, serializers.Serializer):
    token = serializers.CharField(max_length=TOKEN_MAX_LENGTH)
    new_password = serializers.CharField(write_only=True, max_length=128)

    def validate_new_password(self, value):
        validate_password(value)
        return value


_AVATAR_ASSET_KEYS = {
    User.Gender.MALE: "avatar-male",
    User.Gender.FEMALE: "avatar-female",
    User.Gender.OTHER: "avatar-other",
}


class UserSerializer(
    RejectUnknownFieldsMixin, IntegrityErrorHandlingMixin, serializers.ModelSerializer
):
    integrity_error_field = "username"
    integrity_error_message = USERNAME_TAKEN

    username = UsernameField(
        validators=[UniqueValidator(User.objects.activated(), message=USERNAME_TAKEN)]
    )
    avatar = serializers.SerializerMethodField()
    full_name = serializers.CharField(read_only=True)
    payout_account = PayoutAccountSerializer(required=False)

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "username",
            "role",
            "first_name",
            "last_name",
            "full_name",
            "gender",
            "avatar",
            "payout_account",
            "is_active",
            "is_demo",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "email",
            "role",
            "is_active",
            "is_demo",
            "created_at",
        ]
        extra_kwargs = {"gender": {"allow_blank": False}}

    def validate_username(self, value):
        user = self.instance
        if user is not None and user.is_demo and value != user.username:
            raise serializers.ValidationError("A demo account's username is fixed.")
        return value

    def get_avatar(self, obj) -> str | None:
        return _AVATAR_ASSET_KEYS.get(obj.gender)

    @transaction.atomic
    def update(self, instance, validated_data):
        if "username" in validated_data:
            User.objects.free_username(validated_data["username"])
        changes = validated_data.pop("payout_account", None)
        if changes:
            account = getattr(instance, "payout_account", None)
            if account is None:
                raise serializers.ValidationError(
                    {"payout_account": "This account has no payout details."}
                )
            for field, value in changes.items():
                setattr(account, field, value)
            account.save(update_fields=[*changes, "updated_at"])
        return super().update(instance, validated_data)


class AdminUserSerializer(UserSerializer):
    username = serializers.CharField(read_only=True)

    class Meta(UserSerializer.Meta):
        fields = [
            "id",
            "username",
            "role",
            "first_name",
            "last_name",
            "full_name",
            "avatar",
            "is_active",
            "created_at",
        ]
        read_only_fields = fields


class SafeTokenRefreshSerializer(RejectUnknownFieldsMixin, TokenRefreshSerializer):
    refresh = serializers.CharField(max_length=TOKEN_MAX_LENGTH)

    def validate(self, attrs):
        try:
            return super().validate(attrs)
        except User.DoesNotExist as exc:
            raise TokenError("Token is invalid.") from exc
