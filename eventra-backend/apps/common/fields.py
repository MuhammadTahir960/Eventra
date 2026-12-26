from io import BytesIO
from pathlib import Path

from django.core.files.base import ContentFile
from django.db import models
from PIL import Image, ImageOps

from .constants import IMAGE_EXTENSION_VALIDATOR
from .validators import validate_image_upload_size

WEBP_QUALITY = 80


def shrink_image(file, max_side: int) -> ContentFile:
    with Image.open(file) as opened:
        image = ImageOps.exif_transpose(opened)
        image.thumbnail((max_side, max_side))
        has_alpha = image.mode in ("RGBA", "LA", "P")
        image = image.convert("RGBA" if has_alpha else "RGB")
        out = BytesIO()
        image.save(out, "WEBP", quality=WEBP_QUALITY)
    return ContentFile(out.getvalue(), name=Path(file.name).with_suffix(".webp").name)


class ShrunkImageField(models.ImageField):
    def __init__(self, *args, max_side: int = 1600, small_field: str = "", **kwargs):
        self.max_side = max_side
        self.small_field = small_field
        kwargs.setdefault(
            "validators", [IMAGE_EXTENSION_VALIDATOR, validate_image_upload_size]
        )
        super().__init__(*args, **kwargs)

    def deconstruct(self):
        name, path, args, kwargs = super().deconstruct()
        kwargs["max_side"] = self.max_side
        if self.small_field:
            kwargs["small_field"] = self.small_field
        return name, path, args, kwargs

    def pre_save(self, model_instance, add):
        file = getattr(model_instance, self.attname)
        if file and not file._committed:
            shrunk = shrink_image(file, self.max_side)
            if self.small_field:
                copy = ContentFile(shrunk.read(), name=shrunk.name)
                setattr(model_instance, self.small_field, copy)
            file.save(shrunk.name, shrunk, save=False)
        return super().pre_save(model_instance, add)
