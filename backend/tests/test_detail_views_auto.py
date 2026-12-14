"""detail_views_auto: titled details read from a sheet's own text become views (cells of the sheet's grid, trimmed to
their ink), merged without touching a person's work, mapped over HTTP; and the "pack" of stacked items (one mark, a
multiplier) that never raises a double count."""
import sys

import pytest
from fastapi.testclient import TestClient

import detail_views as dv
import detail_views_auto as dva
import main
import overlap_guard as og

from tests.test_detail_views import fake_detect   # noqa: E402  (the fake text reader of the HTTP tests)

SCALE = '1/2" = 1\'-0"'


def W(text, x0, y0, x1, h=0.009):
    return {"text": text, "x0": x0, "y0": y0, "x1": x1, "y1": y0 + h, "size": 12}


def titled(n, title, x, y):
    """A bubble number, its title beside it and the scale under the title (the A853 layout)."""
    return [W(n, x, y, x + 0.012, 0.012), W(title, x + 0.035, y, x + 0.035 + 0.004 * len(title)),
            W(SCALE, x + 0.035, y + 0.012, x + 0.095, 0.007)]


def a853_words():
    """Two rows of two views: elevations on the left, plans on the right; the title block number past x = 0.88."""
    return (titled("4B", "KITCHEN TYPE ISLAND 3 -ELEVATION 1", 0.40, 0.45)
            + titled("4", "KITCHEN TYPE ISLAND 3 - PLAN", 0.70, 0.45)
            + titled("3B", "KITCHEN TYPE ISLAND 2 - ELEVATION 1", 0.40, 0.92)
            + titled("3", "KITCHEN TYPE ISLAND 2 - PLAN", 0.70, 0.92)
            + [W("A853", 0.93, 0.95, 0.98, 0.03)])


# ── one sheet ────────────────────────────────────────────────────────────────────────────────────────────────────
def test_every_titled_detail_becomes_a_cell_of_the_sheet_grid():
    views = {v["detail_no"]: v for v in dva.views_from_words(a853_words())}
    assert set(views) == {"4B", "4", "3B", "3"}
    assert views["4B"]["title"] == "KITCHEN TYPE ISLAND 3 - ELEVATION 1", "the printed '-ELEVATION' is spaced"
    assert views["3"]["scale"] == SCALE
    (x0, y0), (x1, y1) = views["3B"]["rect"]
    assert y0 > 0.45 and y1 > 0.92, "the second row starts under the first row's titles and holds its own title"
    assert views["4B"]["rect"][0][1] == pytest.approx(dva.TOP_MARGIN), "the first row starts at the top of the sheet"
    for v in views.values():
        assert v["rect"][1][0] <= 0.88 + 1e-9, "never into the title block"
    boxes = [v["rect"] for v in views.values()]
    for i, a in enumerate(boxes):
        for b in boxes[i + 1:]:
            ix = min(a[1][0], b[1][0]) - max(a[0][0], b[0][0])
            iy = min(a[1][1], b[1][1]) - max(a[0][1], b[0][1])
            assert ix <= 1e-9 or iy <= 1e-9, "cells never overlap"


def test_no_titles_no_views():
    assert dva.views_from_words([W("NOTE", 0.1, 0.1, 0.2), W("A853", 0.93, 0.95, 0.98)]) == []


def test_the_cell_is_trimmed_to_its_ink_and_a_border_line_is_not_ink():
    import numpy as np
    view = dva.views_from_words(a853_words())[0]
    (cx0, cy0), (cx1, cy1) = view["rect"]
    mask = np.zeros((1000, 1000), dtype=bool)                 # 1 px = 0.001 of the page
    mask[200:400, 300:450] = True                              # the drawing
    mask[int(cy0 * 1000) + 10, int(cx0 * 1000):int(cx1 * 1000)] = True   # a line across the whole cell: a grid line
    (x0, y0), (x1, y1) = dva.trim_to_ink(view, mask)
    assert x0 == pytest.approx(0.30 - dva.INK_PAD, abs=0.0015) and y0 == pytest.approx(0.20 - dva.INK_PAD, abs=0.0015)
    assert x1 >= view["title_rect"][1][0] and y1 >= view["title_rect"][1][1], "the title stays inside"
    assert dva.trim_to_ink(view, np.zeros((1000, 1000), dtype=bool)) == view["rect"], "no ink: the cell"
    assert dva.trim_to_ink(view, None) == view["rect"]


# ── merging ──────────────────────────────────────────────────────────────────────────────────────────────────────
def _found():
    return [{"detail_no": "3", "title": "KITCHEN TYPE ISLAND 2 - PLAN", "scale": SCALE, "rect": [[0.7, 0.5], [0.88, 0.95]]},
            {"detail_no": "3B", "title": "KITCHEN TYPE ISLAND 2 - ELEVATION 1", "scale": SCALE, "rect": [[0.4, 0.5], [0.7, 0.95]]},
            {"detail_no": "H-3", "title": "HEAD AT DOOR", "scale": SCALE, "rect": [[0.1, 0.5], [0.3, 0.95]]}]


def test_a_persons_view_is_kept_and_nothing_is_added_beside_it():
    data = {"views": [{"id": "detailview-A853-3-kitchen-type-island-2-plan-1", "sheet_id": "s#1", "detail_no": "3",
                       "title": "mine", "rect": [[0.1, 0.1], [0.2, 0.2]], "created_by": "ui"}], "links": [], "audit": []}
    stats = dva.merge_sheet(data, "s#1", "A853", _found())
    assert stats["kept"] == 1 and stats["created"] == 2
    mine = [v for v in data["views"] if v["detail_no"] == "3"]
    assert len(mine) == 1 and mine[0]["title"] == "mine" and mine[0]["rect"] == [[0.1, 0.1], [0.2, 0.2]]
    auto = {v["detail_no"]: v for v in data["views"] if v.get("source") == "auto"}
    assert auto["3B"]["id"] == "detailview-A853-3B-kitchen-type-island-2-elevation-1-1"
    assert dv.ID_RE.match(auto[""]["id"]) and auto[""]["title"] == "H-3 HEAD AT DOOR", "a bubble the id rule can't carry"


def test_running_again_is_idempotent_an_edited_view_is_kept_and_a_vanished_one_goes():
    data = {"views": [], "links": [], "audit": []}
    dva.merge_sheet(data, "s#1", "A853", _found())
    ids = sorted(v["id"] for v in data["views"])
    again = dva.merge_sheet(data, "s#1", "A853", _found())
    assert again == {"created": 0, "updated": 0, "kept": 0, "removed": 0}
    assert sorted(v["id"] for v in data["views"]) == ids
    edited = next(v for v in data["views"] if v["detail_no"] == "3B")
    edited.update(rect=[[0.45, 0.55], [0.6, 0.9]], edited=True)
    moved = [dict(f, rect=[[0.41, 0.5], [0.7, 0.95]]) for f in _found()]
    dva.merge_sheet(data, "s#1", "A853", moved)
    assert edited["rect"] == [[0.45, 0.55], [0.6, 0.9]], "a person's correction is never read again"
    stats = dva.merge_sheet(data, "s#1", "A853", [f for f in _found() if f["detail_no"] != "3"])
    assert stats["removed"] == 1 and not any(v["detail_no"] == "3" for v in data["views"])
    forced = dva.merge_sheet(data, "s#1", "A853", moved, force=True)
    assert forced["updated"] >= 1 and edited["edited"] is False and edited["rect"] == [[0.41, 0.5], [0.7, 0.95]]


# ── over HTTP ────────────────────────────────────────────────────────────────────────────────────────────────────
@pytest.fixture
def pid():
    response = TestClient(main.app).post("/api/projects", json={"name": "Detail Map"})
    response.raise_for_status()
    return response.json()["id"]


def test_the_map_builds_views_then_resolves_the_marks(pid, monkeypatch):
    refs = {"plan.pdf": [{"label": "3B/A854", "sheet_no": "A854", "detail_no": "3B", "rect": [[0.5, 0.5], [0.52, 0.53]]},
                         {"label": "5/A999", "sheet_no": "A999", "detail_no": "5", "rect": [[0.6, 0.6], [0.62, 0.63]]}]}
    monkeypatch.setitem(sys.modules, "detail_views_detect", fake_detect(refs=refs))
    monkeypatch.setattr(dva, "read_sheets", lambda project_id, sheet_ids, on_sheet=None: [
        on_sheet(sid, [dict(f) for f in _found()[:2]] if sid == "plan.pdf#2" else []) for sid in sheet_ids] and {})
    client = TestClient(main.app)
    assert client.get(f"/api/projects/{pid}/detail-views/build").json()["state"] == "never"
    state = dva.build(pid)
    assert state["state"] == "done" and state["views_created"] == 2 and state["links_resolved"] == 1
    assert state["links_not_in_package"] == 1
    listed = client.get(f"/api/projects/{pid}/detail-views").json()
    assert listed["auto_map"]["state"] == "done", "the background list never starts a pass in tests"
    link = next(lk for lk in listed["links"] if lk["label"] == "3B/A854")
    assert link["status"] == "resolved" and link["target_view_id"] == "detailview-A854-3B-kitchen-type-island-2-elevation-1-1"
    # Edit box on an auto view: a person's correction, marked edited
    vid = link["target_view_id"]
    patched = client.patch(f"/api/projects/{pid}/detail-views/{vid}", json={"rect": [[0.42, 0.52], [0.69, 0.94]]}).json()
    assert patched["edited"] is True and patched["source"] == "auto"


def test_off_where_background_reads_are_off(pid, monkeypatch):
    monkeypatch.setenv("OTP_OS_READ_BACKGROUND", "0")
    assert dva.enabled() is False
    assert dva.maybe_start(pid, {}) is False


# ── the pack: stacked items as one mark ──────────────────────────────────────────────────────────────────────────
def test_four_stacked_shelves_as_one_pack_raise_no_double_count_and_sum_as_one_mark_times_four():
    sheets = {"A831": {"group": "A831", "label": "A831", "aspect": 1.4, "ft_per_unit": 50.0}}
    shelf = {"id": "c-shelf", "finish_tag": "Shelf", "measure_kind": "count"}
    pack = {"id": "c-pack", "finish_tag": "Shelf - pack of 4", "measure_kind": "count", "multiplier": 4}
    at = [0.5, 0.5]
    stacked = [{"id": f"s{i}", "sheet_id": "A831", "condition_id": "c-shelf", "measure_role": "count",
                "verts_norm": [at], "computed": {"count": 1}} for i in range(4)]
    assert len(og.find_overlaps(stacked, [shelf], sheets)) == 6, "four marks on one spot: every pair is a double count"
    one = [{"id": "p1", "label": "U108-PAN-SH1-4", "sheet_id": "A831", "condition_id": "c-pack", "measure_role": "count",
            "verts_norm": [at], "computed": {"count": 1}}]
    assert og.find_overlaps(one, [pack], sheets) == []
    view = {"id": "v", "sheet_id": "A831", "rect": [[0.4, 0.4], [0.6, 0.6]]}
    summary = dv.summarize({"views": [view], "links": []}, view, {"shapes": one, "conditions": [pack]})
    t = summary["total"]["groups"][0]["types"][0]
    assert (t["count"], t["multiplier"], t["ids"]) == (1, 4, ["U108-PAN-SH1-4"]), "the count is not multiplied"
