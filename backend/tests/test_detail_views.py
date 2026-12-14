"""Detail Views over HTTP: the id rule, rectangle and parent checks, the computed summary (a physical item counted
once across sub-views, the multiplier reported, never applied), links that survive their view's deletion, autolink
(idempotent, three statuses), resolve, and project access. The text reader is a fake module: the real one is
detail_views_detect, tested on its own."""
import json
import sys
import types

import pytest
from fastapi.testclient import TestClient

import main
import store
import users


def _client(name=None):
    # test_project_access's helper, copied: importing that module needs Postgres (test_db), and these tests need files only
    client = TestClient(main.app)          # conftest signs in as the admin seat
    if name:
        client.cookies.set("spline_session", users.make_token(name))
    return client

A853 = "plan.pdf"          # page 1: the island plan (sheet A853)
A854 = "plan.pdf#2"        # page 2: the elevations (sheet A854)

BASE = {"id": "c-base", "finish_tag": "Base cabinet", "color": "#1f2937"}
UPPER = {"id": "c-upper", "finish_tag": "Upper cabinet", "multiplier": 3, "color": "#334155"}
DOOR = {"id": "c-door", "finish_tag": "HM-1", "trade": "doors", "color": "#475569"}


def count(sid, label, x, y, cond, sheet):
    return {"id": sid, "label": label, "sheet_id": sheet, "condition_id": cond["id"], "measure_role": "count",
            "verts_norm": [[x, y]]}


def put(client, pid, shapes, conditions=(BASE, UPPER, DOOR)):
    path = f"/api/projects/{pid}/canvas/annotations"
    doc = client.get(path).json()
    doc.update(base_rev=doc.get("rev", 0), conditions=list(conditions), shapes=shapes,
               sheets=[{"sheet_id": A853}, {"sheet_id": A854}])
    response = client.put(path, json=doc)
    assert response.status_code == 200, response.text


def fake_detect(sheet_numbers=None, refs=None, words=None, suggestion=None):
    """A stand-in for detail_views_detect: page 1 is A853, page 2 is A854 unless told otherwise."""
    numbers = {"A853": A853, "A854": A854} if sheet_numbers is None else sheet_numbers
    by_id = {v: k for k, v in numbers.items()}
    fake = types.ModuleType("detail_views_detect")
    fake.calls = []
    fake.sheet_number = lambda project_id, sheet_id: by_id.get(sheet_id)
    fake.project_sheet_numbers = lambda project_id: dict(numbers)

    def sheet_words(project_id, sheet_id):
        fake.calls.append(sheet_id)
        return (words or {}).get(sheet_id, [{"text": sheet_id}])
    fake.sheet_words = sheet_words
    fake.find_detail_refs = lambda w: list((refs or {}).get(w[0]["text"], [])) if w else []
    fake.suggest_from_words = lambda w, rect: dict(suggestion or {})
    return fake


@pytest.fixture
def pid():
    response = _client().post("/api/projects", json={"name": "Island Kitchens"})
    response.raise_for_status()
    return response.json()["id"]


@pytest.fixture
def det(monkeypatch):
    fake = fake_detect()
    monkeypatch.setitem(sys.modules, "detail_views_detect", fake)
    return fake


def url(pid, tail=""):
    return f"/api/projects/{pid}/detail-views{tail}"


def make(client, pid, **body):
    body.setdefault("sheet_id", A853)
    body.setdefault("rect", [[0.1, 0.1], [0.9, 0.9]])
    response = client.post(url(pid), json=body)
    assert response.status_code == 200, response.text
    return response.json()


# ── id rule ──────────────────────────────────────────────────────────────────────────────────────────────────────
def test_id_rule_counter_and_page_fallback(pid, det):
    client = _client()
    one = make(client, pid, title="KITCHEN TYPE ISLAND 2 - PLAN", detail_no="3")
    assert one["id"] == "detailview-A853-3-kitchen-type-island-2-plan-1" and one["sheet_no"] == "A853"
    two = make(client, pid, title="Kitchen type island 2 plan", detail_no="3", rect=[[0.2, 0.2], [0.3, 0.3]])
    assert two["id"] == "detailview-A853-3-kitchen-type-island-2-plan-2"
    great = make(client, pid, title="Great room", kind="room")
    assert great["id"] == "detailview-A853--great-room-1"
    # a deleted id is never handed out again
    client.delete(url(pid, f"/{two['id']}")).raise_for_status()
    three = make(client, pid, title="Kitchen type island 2 plan", detail_no="3")
    assert three["id"] == "detailview-A853-3-kitchen-type-island-2-plan-3"
    # no sheet number from the reader: the page names the sheet
    det.sheet_number = lambda project_id, sheet_id: None
    page = make(client, pid, sheet_id="file.pdf#53", title="Section")
    assert page["id"] == "detailview-p53--section-1" and page["sheet_no"] is None
    # a given id must follow the rule and be unused
    assert client.post(url(pid), json={"sheet_id": A853, "rect": [[0, 0], [1, 1]], "id": "nope"}).status_code == 422
    assert client.post(url(pid), json={"sheet_id": A853, "rect": [[0, 0], [1, 1]], "id": one["id"]}).status_code == 409
    stored = json.loads((store.PROJECTS_DIR / pid / "takeoff_canvas" / "detail_views.json").read_text())
    assert stored["schema"] == "opentakeoff.detail_views.v1"
    assert [a["op"] for a in stored["audit"]].count("create_view") == 5 and "delete_view" in [a["op"] for a in stored["audit"]]


def test_create_works_without_the_text_reader(pid, monkeypatch):
    monkeypatch.setitem(sys.modules, "detail_views_detect", None)   # import fails
    client = _client()
    view = make(client, pid, sheet_id="file.pdf#7", title="Vanity")
    assert view["id"] == "detailview-p7--vanity-1"
    assert client.post(url(pid, "/suggest"), json={"sheet_id": A853, "rect": [[0, 0], [1, 1]]}).status_code == 503
    assert client.post(url(pid, "/autolink"), json={}).status_code == 503


# ── validation ───────────────────────────────────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("rect", [[[0.1, 0.1], [0.1, 0.5]], [[0.1, 0.1], [1.5, 0.5]], [[0.1, 0.1]], "x", [[-0.2, 0], [0.5, 0.5]]])
def test_bad_rectangles_are_refused(pid, det, rect):
    assert _client().post(url(pid), json={"sheet_id": A853, "rect": rect}).status_code == 422


def test_rect_is_stored_ordered_and_kind_is_checked(pid, det):
    client = _client()
    view = make(client, pid, rect=[[0.8, 0.9], [0.2, 0.1]])
    assert view["rect"] == [[0.2, 0.1], [0.8, 0.9]] and view["kind"] == "detail"
    assert client.post(url(pid), json={"sheet_id": A853, "rect": [[0, 0], [1, 1]], "kind": "closet"}).status_code == 422
    assert client.post(url(pid), json={"sheet_id": A853, "rect": [[0, 0], [1, 1]], "detail_no": "3BB"}).status_code == 422


def test_parent_must_exist_contain_the_child_and_never_cycle(pid, det):
    client = _client()
    unit = make(client, pid, title="Unit", kind="unit", rect=[[0.1, 0.1], [0.6, 0.6]])
    assert client.post(url(pid), json={"sheet_id": A853, "rect": [[0.2, 0.2], [0.3, 0.3]], "parent_id": "ghost"}).status_code == 422
    outside = client.post(url(pid), json={"sheet_id": A853, "rect": [[0.5, 0.5], [0.8, 0.8]], "parent_id": unit["id"]})
    assert outside.status_code == 422 and "inside" in outside.json()["detail"]
    kitchen = make(client, pid, title="Kitchen", kind="room", rect=[[0.2, 0.2], [0.4, 0.4]], parent_id=unit["id"])
    # another sheet: no containment check
    make(client, pid, sheet_id=A854, title="Elevation", rect=[[0.7, 0.7], [0.9, 0.9]], parent_id=kitchen["id"])
    cycle = client.patch(url(pid, f"/{unit['id']}"), json={"parent_id": kitchen["id"]})
    assert cycle.status_code == 422 and "cycle" in cycle.json()["detail"]
    assert client.patch(url(pid, f"/{unit['id']}"), json={"parent_id": unit["id"]}).status_code == 422
    # shrinking the parent past its child is refused; the id never changes on an edit
    assert client.patch(url(pid, f"/{unit['id']}"), json={"rect": [[0.1, 0.1], [0.3, 0.3]]}).status_code == 422
    renamed = client.patch(url(pid, f"/{kitchen['id']}"), json={"title": "Kitchen 2", "not_marked": ["filler strip"]}).json()
    assert renamed["id"] == kitchen["id"] and renamed["title"] == "Kitchen 2" and renamed["not_marked"] == ["filler strip"]
    assert client.patch(url(pid, "/detailview-A853--nope-1"), json={"title": "x"}).status_code == 404


# ── summary ──────────────────────────────────────────────────────────────────────────────────────────────────────
def island(client, pid):
    """View 3 (plan, A853) holds a mark to elevation 3B (A854) and a child view A (A854). Base cabinets B4 and B5
    are drawn in both 3B and A: the plan's total is B1-B5 and U1-U4, nine items."""
    plan = make(client, pid, title="Kitchen type island 2 - plan", detail_no="3", rect=[[0.1, 0.1], [0.5, 0.5]])
    elev = make(client, pid, sheet_id=A854, title="Kitchen type island 2 - elevation 1", detail_no="3B",
                rect=[[0.05, 0.05], [0.45, 0.45]])
    side = make(client, pid, sheet_id=A854, title="Island A", detail_no="4", rect=[[0.55, 0.55], [0.95, 0.95]],
                parent_id=plan["id"])
    link = client.post(url(pid, "/links"), json={"from_sheet_id": A853, "from_rect": [[0.2, 0.2], [0.24, 0.26]],
                                                 "target_sheet_no": "A854", "target_detail_no": "3B"}).json()
    assert link["status"] == "resolved" and link["target_view_id"] == elev["id"] and link["label"] == "3B/A854"
    shapes = [count(f"e-b{i}", f"B{i}", 0.1 + 0.05 * i, 0.1, BASE, A854) for i in (3, 4, 5)]
    shapes += [count(f"e-u{i}", f"U{i}", 0.1 + 0.05 * i, 0.3, UPPER, A854) for i in (1, 2, 3, 4)]
    shapes += [count(f"a-b{i}", f"B{i}", 0.6 + 0.05 * i, 0.7, BASE, A854) for i in (1, 2, 4, 5)]
    shapes += [count("far", "B9", 0.5, 0.5, BASE, A854)]          # between the two views: in neither
    shapes += [count("d1", "", 0.3, 0.3, DOOR, A853)]             # on the plan itself, no label: its id counts
    put(client, pid, shapes)
    return plan, elev, side


def test_summary_counts_a_physical_item_once_across_sub_views(pid, det):
    client = _client()
    plan, elev, side = island(client, pid)
    body = client.get(url(pid, f"/{plan['id']}/summary")).json()
    groups = {g["category"]: g for g in body["total"]["groups"]}
    kitchen = {t["label"]: t for t in groups["Kitchen"]["types"]}
    assert kitchen["Base cabinet"]["count"] == 5 and kitchen["Base cabinet"]["ids"] == ["B1", "B2", "B3", "B4", "B5"]
    assert kitchen["Upper cabinet"]["count"] == 4 and groups["Kitchen"]["count"] == 9
    # the multiplier is reported, never applied
    assert kitchen["Upper cabinet"]["multiplier"] == 3 and kitchen["Base cabinet"]["multiplier"] == 1
    # a condition with a trade groups by the trade's name
    assert groups["Doors"]["types"][0]["ids"] == ["d1"] and body["total"]["count"] == 10
    assert body["own"]["count"] == 1 and body["own"]["groups"][0]["category"] == "Doors"
    subs = {s["view_id"]: s for s in body["sub_items"]}
    assert subs[side["id"]]["via"] == "child" and subs[side["id"]]["summary"]["count"] == 4
    assert subs[elev["id"]]["via"] == "link" and subs[elev["id"]]["summary"]["count"] == 7
    assert body["unresolved_links"] == [] and body["view"]["id"] == plan["id"]


def test_summary_is_cycle_safe(pid, det):
    client = _client()
    plan, elev, _side = island(client, pid)
    # the elevation points back at the plan
    client.post(url(pid, "/links"), json={"from_sheet_id": A854, "from_rect": [[0.3, 0.4], [0.32, 0.42]],
                                          "target_sheet_no": "A853", "target_detail_no": "3"}).raise_for_status()
    body = client.get(url(pid, f"/{plan['id']}/summary")).json()
    assert body["total"]["count"] == 10
    elev_item = next(s for s in body["sub_items"] if s["view_id"] == elev["id"])
    assert elev_item["sub_items"] == []   # the plan is on the path: not expanded again
    back = client.get(url(pid, f"/{elev['id']}/summary")).json()
    assert back["total"]["count"] == 10   # from the elevation, the plan (and its child) are sub-items


def test_deleting_a_view_leaves_its_links_unresolved(pid, det):
    client = _client()
    plan, elev, _side = island(client, pid)
    assert client.delete(url(pid, f"/{elev['id']}")).json() == {"deleted": elev["id"]}
    links = client.get(url(pid)).json()["links"]
    assert len(links) == 1 and links[0]["status"] == "unresolved" and links[0]["target_view_id"] is None
    body = client.get(url(pid, f"/{plan['id']}/summary")).json()
    assert body["unresolved_links"] == [{"label": "3B/A854", "status": "unresolved"}]
    assert client.delete(url(pid, f"/{elev['id']}")).status_code == 404
    # drawing the view again resolves the mark
    again = make(client, pid, sheet_id=A854, title="Elevation again", detail_no="3B", rect=[[0.05, 0.05], [0.45, 0.45]])
    assert client.get(url(pid)).json()["links"][0]["target_view_id"] == again["id"]


# ── autolink, links, resolve, suggest ────────────────────────────────────────────────────────────────────────────
def test_autolink_is_idempotent_and_sets_three_statuses(pid, monkeypatch):
    refs = {A853: [{"detail_no": "3B", "sheet_no": "A854", "label": "3B/A854", "rect": [[0.2, 0.2], [0.24, 0.26]]},
                   {"detail_no": "5", "sheet_no": "A854", "label": "5/A854", "rect": [[0.3, 0.2], [0.34, 0.26]]},
                   {"detail_no": "3B", "sheet_no": "A855", "label": "3B/A855", "rect": [[0.4, 0.2], [0.44, 0.26]]},
                   {"detail_no": "", "sheet_no": "", "label": "junk", "rect": [[0, 0], [0, 0]]}]}
    fake = fake_detect(refs=refs)
    monkeypatch.setitem(sys.modules, "detail_views_detect", fake)
    client = _client()
    elev = make(client, pid, sheet_id=A854, title="Elevation", detail_no="3B", rect=[[0.05, 0.05], [0.45, 0.45]])
    make(client, pid, sheet_id=A854, title="Elevation", detail_no="3B", rect=[[0.5, 0.05], [0.9, 0.45]])
    first = client.post(url(pid, "/autolink"), json={}).json()
    assert first["created"] == 3 and first["scanned_sheets"] == 2 and sorted(fake.calls) == [A853, A854]
    status = {lk["label"]: lk for lk in first["links"]}
    assert status["3B/A854"]["status"] == "resolved" and status["3B/A854"]["target_view_id"] == elev["id"]   # lowest n
    assert status["5/A854"]["status"] == "unresolved" and status["3B/A855"]["status"] == "not_in_package"
    assert all(lk["source"] == "autolink" and lk["id"].startswith("lnk-") and len(lk["id"]) == 16 for lk in first["links"])
    second = client.post(url(pid, "/autolink"), json={"sheet_ids": [A853]}).json()
    assert second["created"] == 0 and second["updated"] == 0 and len(second["links"]) == 3
    # a view drawn since resolves the next run's link
    five = make(client, pid, sheet_id=A854, title="Detail five", detail_no="5", rect=[[0.5, 0.5], [0.9, 0.9]])
    assert {lk["label"]: lk for lk in client.get(url(pid)).json()["links"]}["5/A854"]["target_view_id"] == five["id"]
    third = client.post(url(pid, "/autolink")).json()
    assert third["created"] == 0 and third["updated"] == 0
    stored = json.loads((store.PROJECTS_DIR / pid / "takeoff_canvas" / "detail_views.json").read_text())
    assert [a for a in stored["audit"] if a["op"] == "autolink"][0]["created"] == 3


def test_resolve_and_suggest(pid, monkeypatch):
    fake = fake_detect(suggestion={"detail_no": "3B", "title": "KITCHEN TYPE ISLAND 2 - ELEVATION 1",
                                   "words": ["3B", "KITCHEN"], "confidence": 0.8})
    monkeypatch.setitem(sys.modules, "detail_views_detect", fake)
    client = _client()
    view = make(client, pid, sheet_id=A854, title="Elevation", detail_no="3B")
    assert client.get(url(pid, "/resolve"), params={"sheet_no": "a854", "detail_no": "3b"}).json()["view"]["id"] == view["id"]
    assert client.get(url(pid, "/resolve"), params={"sheet_no": "A854", "detail_no": "9"}).status_code == 404
    got = client.post(url(pid, "/suggest"), json={"sheet_id": A854, "rect": [[0.1, 0.1], [0.5, 0.5]]}).json()
    assert got == {"sheet_no": "A854", "detail_no": "3B", "title": "KITCHEN TYPE ISLAND 2 - ELEVATION 1",
                   "suggested_id": "detailview-A854-3B-kitchen-type-island-2-elevation-1-1",
                   "words": ["3B", "KITCHEN"], "confidence": 0.8}
    # a manual link to the same mark twice is one link
    body = {"from_sheet_id": A853, "from_rect": [[0.2, 0.2], [0.24, 0.26]], "target_sheet_no": "A854", "target_detail_no": "3B"}
    a, b = client.post(url(pid, "/links"), json=body).json(), client.post(url(pid, "/links"), json=body).json()
    assert a["id"] == b["id"] and len(client.get(url(pid)).json()["links"]) == 1 and a["source"] == "manual"


def test_category_keywords():
    import detail_views as dv
    assert dv.category_for({"finish_tag": "Grab bar 36"}) == "Bathroom accessories"
    assert dv.category_for({"finish_tag": "Tall cabinet"}) == "Kitchen"
    assert dv.category_for({"finish_tag": "Linen tower"}) == "Vanity"
    assert dv.category_for({"finish_tag": "Sink base"}) == "Vanity"
    assert dv.category_for({"finish_tag": "Bifold door"}) == "Doors"
    assert dv.category_for({"finish_tag": "Window stool"}) == "Windows"
    assert dv.category_for({"finish_tag": "Closet shelf and rod"}) == "Closets and shelves"
    assert dv.category_for({"finish_tag": "Crown"}) == "Other"
    assert dv.category_for({"finish_tag": "Crown", "trade": "casework"}) == "Casework & millwork"


# ── access ───────────────────────────────────────────────────────────────────────────────────────────────────────
def test_an_estimator_without_the_project_cannot_read_or_change_views(pid, det):
    client = _client()
    view = make(client, pid, title="Plan")
    sam = _client("Sam Estimator")
    assert sam.get(url(pid)).status_code == 403
    assert sam.get(url(pid, f"/{view['id']}/summary")).status_code == 403
    assert sam.post(url(pid), json={"sheet_id": A853, "rect": [[0, 0], [1, 1]]}).status_code == 403
    assert sam.patch(url(pid, f"/{view['id']}"), json={"title": "x"}).status_code == 403
    assert sam.delete(url(pid, f"/{view['id']}")).status_code == 403
    assert sam.post(url(pid, "/autolink"), json={}).status_code == 403
    assert client.get("/api/projects/nope/detail-views").status_code == 404
