from io import BytesIO

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from apps.sports.factories import TeamFactory
from apps.venues.factories import VenueFactory

pytestmark = pytest.mark.django_db


def upload(name, size, mode="RGB", image_format="JPEG", exif=None):
    out = BytesIO()
    colour = (255, 0, 0, 128) if mode == "RGBA" else "red"
    Image.new(mode, size, colour).save(out, image_format, exif=exif or b"")
    return SimpleUploadedFile(name, out.getvalue())


def stored(field):
    field.open()
    with Image.open(field) as image:
        image.load()
        return image


class TestShrunkImageField:
    def test_a_large_photo_is_stored_as_a_small_webp(self):
        venue = VenueFactory(photo=upload("hall.jpg", (4000, 3000)))

        image = stored(venue.photo)
        assert venue.photo.name.endswith(".webp")
        assert image.format == "WEBP"
        assert image.size == (1600, 1200)

    def test_a_photo_also_gets_a_small_copy_and_a_new_photo_a_new_one(self):
        venue = VenueFactory(photo=upload("hall.jpg", (4000, 3000)))
        first = venue.photo_small.name

        assert stored(venue.photo).size == (1600, 1200)
        assert stored(venue.photo_small).size == (640, 480)

        venue.name = "Renamed Hall"
        venue.save()
        assert venue.photo_small.name == first

        venue.photo = upload("hall.jpg", (3000, 3000))
        venue.save()
        venue.refresh_from_db()
        assert venue.photo_small.name != first
        assert stored(venue.photo_small).size == (640, 640)

    def test_the_cameras_turn_is_applied_and_its_metadata_dropped(self):
        exif = Image.Exif()
        exif[0x0112] = 6
        exif[0x8825] = {1: "N"}
        venue = VenueFactory(photo=upload("hall.jpg", (300, 200), exif=exif))

        image = stored(venue.photo)
        assert image.size == (200, 300)
        assert not image.getexif()

    def test_a_logo_keeps_its_transparency_at_badge_size(self):
        team = TeamFactory(logo=upload("crest.png", (2000, 2000), "RGBA", "PNG"))

        image = stored(team.logo)
        assert image.size == (1024, 1024)
        assert image.mode == "RGBA"

    def test_a_stored_image_is_not_encoded_again_on_later_saves(self):
        venue = VenueFactory(photo=upload("hall.jpg", (800, 600)))
        name = venue.photo.name

        venue.name = "Renamed Hall"
        venue.save()
        assert venue.photo.name == name
