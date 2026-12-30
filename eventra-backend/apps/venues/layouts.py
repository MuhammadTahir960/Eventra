import json
import math
import re

from django.core.exceptions import ValidationError

from apps.common.validators import validate_display_name, validate_no_web_address

from .constants import (
    LAYOUT_DECOR_STYLES,
    LAYOUT_GEOMETRY,
    LAYOUT_ID_PATTERN,
    LAYOUT_MAX_BYTES,
    LAYOUT_MAX_CHAIRS,
    LAYOUT_MAX_COORDINATE,
    LAYOUT_MAX_ELEMENTS,
    LAYOUT_MAX_POINTS,
    LAYOUT_MAX_ROWS,
    LAYOUT_MAX_SEATS_PER_ROW,
    VENUE_MAX_CAPACITY,
)

_BASE_KEYS = {
    "rows": {"id", "kind", "name", "shape", "rows"},
    "table": {"id", "kind", "name", "chairs"},
    "standing": {"id", "kind", "name", "capacity", "points"},
    "decor": {"id", "kind", "name", "style", "points"},
}
_OPTIONAL_KEYS = {"rows": {"points"}, "decor": {"label"}}


def _fail(where: str, message: str):
    raise ValidationError(f"{where}: {message}")


def _number(where, value):
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or abs(value) > LAYOUT_MAX_COORDINATE
    ):
        _fail(where, "must be a number within the map")


def _count(where, value, maximum):
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or not 1 <= value <= maximum
    ):
        _fail(where, f"must be a whole number from 1 to {maximum}")


def _points(where, points):
    if not isinstance(points, list) or not 3 <= len(points) <= LAYOUT_MAX_POINTS:
        _fail(where, f"needs 3 to {LAYOUT_MAX_POINTS} corners")
    for point in points:
        if not isinstance(point, list) or len(point) != 2:
            _fail(where, "each corner is an [x, y] pair")
        for value in point:
            _number(where, value)


def _rows(where, rows):
    if not isinstance(rows, list) or not 1 <= len(rows) <= LAYOUT_MAX_ROWS:
        _fail(where, f"needs 1 to {LAYOUT_MAX_ROWS} rows")
    labels = set()
    for row in rows:
        if not isinstance(row, list) or len(row) != 2 or not isinstance(row[0], str):
            _fail(where, 'each row is a ["label", seat count] pair')
        label, seats = row
        if not 1 <= len(label) <= 10 or not label.isalnum():
            _fail(where, "row labels are 1 to 10 letters or digits")
        if label in labels:
            _fail(where, f"row {label} appears twice")
        labels.add(label)
        _count(f"{where}, row {label}", seats, LAYOUT_MAX_SEATS_PER_ROW)


def _element(element) -> None:
    if not isinstance(element, dict):
        raise ValidationError("Each element must be an object.")
    kind, name = element.get("kind"), element.get("name")
    if not isinstance(kind, str) or kind not in _BASE_KEYS:
        raise ValidationError(f"Unknown element kind: {str(kind)[:20]}.")
    if not isinstance(name, str) or not 1 <= len(name) <= 50:
        raise ValidationError("Every element needs a name of 1 to 50 characters.")
    where = name
    try:
        validate_display_name(name)
        validate_no_web_address(name)
    except ValidationError as exc:
        _fail(where, exc.messages[0])
    if not isinstance(element.get("id"), str) or not re.fullmatch(
        LAYOUT_ID_PATTERN, element["id"]
    ):
        _fail(where, "id must be 1 to 24 letters, digits, - or _")

    shape = element.get("shape") if kind == "rows" else None
    if not isinstance(shape, str | None) or (kind, shape) not in LAYOUT_GEOMETRY:
        _fail(where, "shape must be arc, grid or fill")
    geometry = LAYOUT_GEOMETRY[(kind, shape)]
    allowed = _BASE_KEYS[kind] | _OPTIONAL_KEYS.get(kind, set()) | geometry
    keys = set(element)
    if unknown := keys - allowed:
        _fail(where, "unknown keys: " + ", ".join(sorted(unknown)[:5]))
    if missing := (_BASE_KEYS[kind] | geometry) - keys:
        _fail(where, "missing keys: " + ", ".join(sorted(missing)))
    for key in geometry:
        _number(f"{where}, {key}", element[key])

    if kind == "rows":
        _rows(where, element["rows"])
        if shape == "fill":
            _points(where, element.get("points"))
            edge = element["edge"]
            if type(edge) is not int or not 0 <= edge < len(element["points"]):
                _fail(where, "edge must be the number of one of its corners")
        elif "points" in element:
            _fail(where, "only a filled shape has corners")
    elif kind == "table":
        _count(f"{where}, chairs", element["chairs"], LAYOUT_MAX_CHAIRS)
    elif kind == "standing":
        _count(f"{where}, capacity", element["capacity"], VENUE_MAX_CAPACITY)
        _points(where, element["points"])
    else:
        _points(where, element["points"])
        style = element["style"]
        if not isinstance(style, str) or style not in LAYOUT_DECOR_STYLES:
            _fail(where, "style must be stage, pitch or other")
        if not isinstance(element.get("label", True), bool):
            _fail(where, "label must be true or false")


def sections(layout: dict) -> list[dict]:
    return [e for e in layout["elements"] if e["kind"] != "decor"]


def seat_total(layout: dict) -> int:
    total = 0
    for element in sections(layout):
        if element["kind"] == "rows":
            total += sum(seats for _label, seats in element["rows"])
        elif element["kind"] == "table":
            total += element["chairs"]
        else:
            total += element["capacity"]
    return total


def validate_layout(layout, *, capacity: int) -> dict:
    if not isinstance(layout, dict) or set(layout) != {"elements"}:
        raise ValidationError('A layout is an object with one key, "elements".')
    if len(json.dumps(layout)) > LAYOUT_MAX_BYTES:
        raise ValidationError("This layout is too large.")
    elements = layout["elements"]
    if not isinstance(elements, list) or not 1 <= len(elements) <= LAYOUT_MAX_ELEMENTS:
        raise ValidationError(f"A layout has 1 to {LAYOUT_MAX_ELEMENTS} elements.")
    ids, names = set(), set()
    for element in elements:
        _element(element)
        if element["id"] in ids:
            _fail(element["name"], "another element has the same id")
        ids.add(element["id"])
        if element["kind"] != "decor":
            if element["name"].casefold() in names:
                _fail(element["name"], "two sections can't share a name")
            names.add(element["name"].casefold())
    if not names:
        raise ValidationError("A layout needs at least one section that sells tickets.")
    total = seat_total(layout)
    if total > capacity:
        raise ValidationError(
            f"This seat map has {total:,} places, more than this venue's "
            f"capacity of {capacity:,}."
        )
    return layout


def seat_specs(layout: dict, closed: set[str]):
    for element in sections(layout):
        name = element["name"]
        if name in closed:
            continue
        if element["kind"] == "rows":
            for label, seats in element["rows"]:
                for number in range(1, seats + 1):
                    yield name, label, number, False
        elif element["kind"] == "table":
            for number in range(1, element["chairs"] + 1):
                yield name, "", number, False
        else:
            for number in range(1, element["capacity"] + 1):
                yield name, "", number, True
