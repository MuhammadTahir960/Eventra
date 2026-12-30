import copy

import pytest
from django.core.exceptions import ValidationError

from ..factories import SIMPLE_LAYOUT
from ..layouts import seat_specs, seat_total, validate_layout

PIT = {
    "id": "p1",
    "kind": "standing",
    "name": "Standing pit",
    "capacity": 3,
    "points": [[0, 0], [10, 0], [10, 10]],
}
TABLE = {
    "id": "t1",
    "kind": "table",
    "name": "T1",
    "chairs": 2,
    "cx": 5,
    "cy": 5,
    "r": 3,
}
STAGE = {
    "id": "d1",
    "kind": "decor",
    "name": "Stage",
    "style": "stage",
    "points": [[0, 0], [10, 0], [10, 10]],
}


def _layout(*extra):
    layout = copy.deepcopy(SIMPLE_LAYOUT)
    layout["elements"] += copy.deepcopy(list(extra))
    return layout


def _main(**changes):
    layout = _layout()
    layout["elements"][0].update(changes)
    return layout


def test_a_full_layout_passes_and_counts_every_place():
    layout = _layout(PIT, TABLE, STAGE)
    assert validate_layout(layout, capacity=15) is layout
    assert seat_total(layout) == 15


@pytest.mark.parametrize(
    "layout",
    [
        {"elements": []},
        {"elements": [STAGE]},
        {"elements": SIMPLE_LAYOUT["elements"], "extra": 1},
        _main(kind="balcony"),
        _main(shape="spiral"),
        _main(onclick="alert(1)"),
        _main(x=float("nan")),
        _main(x=True),
        _main(x=10**9),
        _main(name="<img src=x>"),
        _main(name="Confirm at evil-site.com"),
        _main(id="has space"),
        _main(rows=[["A", 0]]),
        _main(rows=[["A", 501]]),
        _main(rows=[["A", 2], ["A", 3]]),
        _main(rows=[["A-1", 2]]),
        _main(points=[[0, 0], [1, 1], [2, 2]]),
        _layout({**PIT, "id": "s1"}),
        _layout({**PIT, "name": "MAIN"}),
        _layout({**TABLE, "chairs": 31}),
        _layout({**PIT, "points": [[0, 0], [1, 1]]}),
        _layout({**STAGE, "style": "screen"}),
        _main(kind=["rows"]),
        _main(shape={}),
        _layout({**STAGE, "style": []}),
    ],
)
def test_anything_outside_the_format_is_refused(layout):
    with pytest.raises(ValidationError):
        validate_layout(layout, capacity=1000)


def test_a_big_standing_area_is_refused_by_the_venue_fit():
    with pytest.raises(ValidationError, match="20,010 places, more than"):
        validate_layout(_layout({**PIT, "capacity": 20_000}), capacity=40)


def test_a_layout_must_fit_the_venue():
    with pytest.raises(ValidationError, match="more than this venue's capacity of 9"):
        validate_layout(_layout(), capacity=9)


def test_a_filled_shape_has_corners_and_an_edge():
    layout = _main(
        shape="fill",
        points=[[0, 0], [50, 0], [50, 50]],
        edge=0,
        rowGap=5,
        seatGap=5,
    )
    del layout["elements"][0]["x"], layout["elements"][0]["y"]
    del layout["elements"][0]["rot"]
    assert validate_layout(layout, capacity=10)


@pytest.mark.parametrize("edge", [3, -1, 0.5])
def test_a_filled_shape_edge_names_one_of_its_corners(edge):
    layout = _main(
        shape="fill", points=[[0, 0], [50, 0], [50, 50]], edge=edge, rowGap=5, seatGap=5
    )
    for key in ("x", "y", "rot"):
        del layout["elements"][0][key]
    with pytest.raises(ValidationError, match="edge"):
        validate_layout(layout, capacity=10)


def test_seats_come_from_the_open_sections_only():
    layout = _layout(PIT, TABLE, STAGE)
    specs = list(seat_specs(layout, closed={"Main"}))
    assert specs == [
        ("Standing pit", "", 1, True),
        ("Standing pit", "", 2, True),
        ("Standing pit", "", 3, True),
        ("T1", "", 1, False),
        ("T1", "", 2, False),
    ]
    assert len(list(seat_specs(layout, closed=set()))) == 15
