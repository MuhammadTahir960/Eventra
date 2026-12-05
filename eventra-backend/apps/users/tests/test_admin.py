import pytest
from django.contrib.admin.sites import AdminSite
from django.test import Client

from apps.audit.models import AuditEntry
from apps.common.constants import Roles

from ..admin import CustomUserAdmin
from ..factories import UserFactory
from ..models import User

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("field", ["first_name", "last_name"])
def test_django_admin_applies_the_name_rule(rf, admin_user, field):
    request = rf.get("/")
    request.user = admin_user
    user = UserFactory()
    form_class = CustomUserAdmin(User, AdminSite()).get_form(request, obj=user)
    assert field in form_class(data={field: "<b>Omar</b>"}, instance=user).errors
    assert field not in form_class(data={field: "O'Neil-Smith"}, instance=user).errors


@pytest.fixture
def superuser():
    return UserFactory(role=Roles.ADMIN, is_staff=True, is_superuser=True)


@pytest.fixture
def site(superuser):
    client = Client()
    client.force_login(superuser)
    return client


def _change_form_data(client, url):
    form = client.get(url).context["adminform"].form
    data = {}
    for name, field in form.fields.items():
        value = form.initial.get(name, field.initial)
        if value is None or value is False:
            continue
        if value is True:
            data[name] = "on"
        elif hasattr(value, "all") or isinstance(value, (list, tuple, set)):
            items = value.all() if hasattr(value, "all") else value
            data[name] = [str(getattr(item, "pk", item)) for item in items]
        else:
            data[name] = str(getattr(value, "pk", value))
    return data


def test_a_superuser_can_change_a_role_and_it_is_logged(site, superuser):
    user = UserFactory(email="first.last+tickets@gmail.com", role=Roles.ATTENDEE)
    url = f"/django-admin/users/user/{user.pk}/change/"
    data = _change_form_data(site, url)
    data["role"] = Roles.ORGANIZER

    response = site.post(url, data)

    assert response.status_code == 302
    user.refresh_from_db()
    assert user.role == Roles.ORGANIZER
    entry = AuditEntry.objects.get(action=AuditEntry.Action.CHANGED_ROLE)
    assert (entry.actor, entry.person, entry.details) == (
        superuser,
        user,
        {"old_role": Roles.ATTENDEE, "new_role": Roles.ORGANIZER},
    )


def test_the_admin_form_still_refuses_a_second_account_for_a_mailbox(site):
    UserFactory(email="firstlast@gmail.com")
    user = UserFactory(email="someone@example.com")
    url = f"/django-admin/users/user/{user.pk}/change/"
    data = _change_form_data(site, url)
    data["email"] = "First.Last+again@googlemail.com"

    response = site.post(url, data)

    assert response.status_code == 200
    assert response.context["adminform"].form.errors
