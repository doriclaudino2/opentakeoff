"""Detail Views: rectangles over a drawing's details, the detail marks that link to them, and what is inside them.

A view is a rectangle on one sheet with a readable id (``detailview-A853-3B-kitchen-type-island-2-elevation-1``);
a link is a detail mark printed on a plan (``3B`` stacked over ``A853``) that points at a view by sheet and detail
number. The summary of a view is never typed: it is computed from the canvas shapes inside the rectangle, plus the
views nested in it and the views its marks point to, each physical item (shape label) counted once per type.

Views and links are their own record, ``takeoff_canvas/detail_views.json``, never fields in ``annotations.json``,
so a canvas autosave cannot drop them; every change lands in the record's audit list. Only the files workspace is
supported in this first slice: with collaboration storage active the routes answer 501 instead of writing a file
that the team would not see. Text reading (sheet numbers, detail titles, printed marks) is the sibling module
``detail_views_detect``, imported where it is used so the views still list and summarize without it.

Contract: docs/detail-views/CONTRACT.md.
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

import durable
import store
from deps import current_user, require_auth
from project_access import can_access
from project_lock import project_write_lock

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/projects/{project_id}/detail-views", dependencies=[Depends(require_auth)])

SCHEMA = "opentakeoff.detail_views.v1"
KINDS = ("building", "floor", "unit", "room", "assembly", "detail")
ID_RE = re.compile(r"^detailview-([A-Z]{1,3}\d{1,4}[A-Z]?|p\d+)-([0-9]{0,2}[A-Za-z]?)-([a-z0-9][a-z0-9-]*?)-(\d+)$")
SHEET_NO_RE = re.compile(r"^[A-Z]{1,3}\d{1,4}[A-Z]?$")
DETAIL_NO_RE = re.compile(r"^[0-9]{0,2}[A-Za-z]?$")
SLUG_MAX = 60
MAX_DEPTH = 6
MAX_AUDIT = 5000
EPS = 1e-6

# Display names for a condition's trade; a trade outside this list prints through the trade catalog.
TRADE_NAMES = {"casework": "Casework & millwork", "millwork": "Casework & millwork", "doors": "Doors",
               "windows": "Windows", "doors and windows": "Doors & windows", "finish carpentry": "Finish carpentry",
               "wood base": "Finish carpentry", "toilet accessories": "Bathroom accessories",
               "accessories": "Bathroom accessories"}

# Keyword rules ported from the Company Brain viewer's _tree_category: the first rule whose words appear wins.
CATEGORY_RULES = (
    ("Bathroom accessories", re.compile(r"grab\s*bar|accessor|towel|mirror|toilet\s*paper|soap|robe\s*hook")),
    ("Kitchen", re.compile(r"\b(upper|base|tall|wall|pantry)\s*(cab|cabinet)s?\b|\bcabinet\s*(upper|base|tall)\b")),
    ("Vanity", re.compile(r"sink\s*base|linen\s*tower|vanity|vanities|\bbase\b")),
    ("Doors", re.compile(r"\bdoors?\b")),
    ("Windows", re.compile(r"\bwindows?\b")),
    ("Closets and shelves", re.compile(r"shel(f|ves)|closet")),
)


class DetectUnavailable(Exception):
    """The text reader (detail_views_detect) is not installed in this build."""


# ── access ───────────────────────────────────────────────────────────────────────────────────────────────────────
def _require(project_id: str, user: dict, need: str) -> None:
    if not store.is_safe_id(project_id) or store.get_project(project_id) is None:
        raise HTTPException(status_code=404, detail="project not found")
    if not can_access(project_id, user, need):
        raise HTTPException(status_code=403, detail="You don't have access to this project." if need == "read"
                            else "Your project role can't change detail views.")
    from collab.config import read_enabled
    if read_enabled(project_id):
        # the team reads collaboration storage, not this file: writing it there would hide views from everyone else
        raise HTTPException(status_code=501, detail="Detail views are not available in shared (team) projects yet.")


def _actor(user: dict) -> str:
    return "agent" if user.get("role") in ("agent", "service", "system") else "ui"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _detect():
    """The sibling text reader, imported on use: a build without it still lists, edits and summarizes views."""
    try:
        import detail_views_detect as det
    except ImportError as error:
        raise DetectUnavailable(str(error)) from error
    return det


def _detect_or_503():
    try:
        return _detect()
    except DetectUnavailable:
        raise HTTPException(status_code=503, detail="Reading detail marks from the drawings is not available in this "
                                                    "build (detail_views_detect is missing). Draw and link views by hand.")


# ── storage ──────────────────────────────────────────────────────────────────────────────────────────────────────
def _path(project_id: str) -> Path:
    return store.PROJECTS_DIR / project_id / "takeoff_canvas" / "detail_views.json"


def load(project_id: str) -> dict:
    """The project's record; a missing file is an empty record. An unreadable one stops the call (503) rather than
    reading as empty, so the next write cannot overwrite views it failed to read."""
    path = _path(project_id)
    empty = {"schema": SCHEMA, "views": [], "links": [], "audit": []}
    if not path.exists():
        return empty
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        log.warning("detail views: unreadable record for %s", project_id)
        raise HTTPException(status_code=503, detail="The detail views record could not be read. Restore "
                                                    "takeoff_canvas/detail_views.json from a backup before changing views.")
    if not isinstance(data, dict):
        raise HTTPException(status_code=503, detail="The detail views record is invalid. Restore it from a backup.")
    for key in ("views", "links", "audit"):
        if not isinstance(data.get(key), list):
            data[key] = []
    data["schema"] = SCHEMA
    return data


def _save(project_id: str, data: dict) -> None:
    """Atomic, durable replace (the way overlap_api saves its reviews): a crash leaves the old file or the new one."""
    data["audit"] = data.get("audit", [])[-MAX_AUDIT:]
    path = _path(project_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    durable.replace(tmp, path)


def _audit(data: dict, user: dict, op: str, item_id: str) -> None:
    data.setdefault("audit", []).append({"ts": _now(), "actor": _actor(user), "op": op, "id": item_id,
                                         "by": user.get("name") or ""})


def _read_annotations(project_id: str) -> dict:
    import main
    return main._read_annotations(project_id)


# ── geometry and validation ──────────────────────────────────────────────────────────────────────────────────────
def norm_rect(raw: Any, what: str = "rect") -> list[list[float]]:
    """[[x0,y0],[x1,y1]] in 0..1, ordered so x0<x1 and y0<y1. Two corners in any order are accepted; a rectangle
    with no area or outside the sheet is refused."""
    try:
        (ax, ay), (bx, by) = raw
        vals = [float(ax), float(ay), float(bx), float(by)]
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail=f"{what} must be [[x0, y0], [x1, y1]]")
    if not all(math.isfinite(v) and -EPS <= v <= 1 + EPS for v in vals):
        raise HTTPException(status_code=422, detail=f"{what} must lie on the sheet (0..1, top-left origin)")
    vals = [min(1.0, max(0.0, v)) for v in vals]
    x0, x1 = sorted((vals[0], vals[2]))
    y0, y1 = sorted((vals[1], vals[3]))
    if x1 - x0 <= EPS or y1 - y0 <= EPS:
        raise HTTPException(status_code=422, detail=f"{what} has no area")
    return [[x0, y0], [x1, y1]]


def _inside_point(rect, x: float, y: float) -> bool:
    (x0, y0), (x1, y1) = rect
    return x0 - EPS <= x <= x1 + EPS and y0 - EPS <= y <= y1 + EPS


def _rect_inside(inner, outer) -> bool:
    return _inside_point(outer, *inner[0]) and _inside_point(outer, *inner[1])


def _centre(rect) -> tuple[float, float]:
    (x0, y0), (x1, y1) = rect
    return (x0 + x1) / 2, (y0 + y1) / 2


def _centroid(verts) -> tuple[float, float] | None:
    pts = []
    for p in verts or []:
        try:
            pts.append((float(p[0]), float(p[1])))
        except (TypeError, ValueError, IndexError):
            continue
    if not pts:
        return None
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


def _norm_sheet_no(value) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def _norm_detail_no(value) -> str:
    return str(value or "").strip().upper()


def _page(sheet_id: str) -> str:
    tail = str(sheet_id).rsplit("#", 1)
    return f"p{tail[1]}" if len(tail) == 2 and tail[1].isdigit() else "p1"


def slug(text) -> str:
    out = "-".join(re.findall(r"[a-z0-9]+", str(text or "").lower()))[:SLUG_MAX].strip("-")
    return out


def _id_n(view_id: str) -> int:
    m = ID_RE.match(view_id or "")
    return int(m.group(4)) if m else 10 ** 9


def build_id(data: dict, sheet_id: str, sheet_no: str | None, detail_no: str, title: str, kind: str) -> str:
    """detailview-<sheet_no>-<detail_no>-<slug(title)>-<n>; n is one more than any id with the same stem ever used
    in this project (deleted ones too, from the audit), so a link or a note naming an old id never lands on a new view."""
    sheet = _norm_sheet_no(sheet_no)
    seg_sheet = sheet if SHEET_NO_RE.match(sheet) else _page(sheet_id)
    seg_slug = slug(title) or slug(kind) or "view"
    stem = f"detailview-{seg_sheet}-{detail_no}-{seg_slug}-"
    used = {v.get("id") for v in data.get("views", [])} | {a.get("id") for a in data.get("audit", [])}
    taken = [int(u[len(stem):]) for u in used if isinstance(u, str) and u.startswith(stem) and u[len(stem):].isdigit()]
    return f"{stem}{max(taken, default=0) + 1}"


def _check_detail_no(value) -> str:
    detail = str(value or "").strip()
    if not DETAIL_NO_RE.match(detail):
        raise HTTPException(status_code=422, detail="detail_no is the bubble number: up to two digits and one letter (3, 12, 3B)")
    return detail


def _view(data: dict, vid: str) -> dict | None:
    return next((v for v in data.get("views", []) if v.get("id") == vid), None)


def _check_parent(data: dict, view: dict) -> None:
    """The parent exists, is not the view or one of its descendants, and (on the same sheet) contains the view."""
    parent_id = view.get("parent_id")
    if not parent_id:
        return
    parent = _view(data, parent_id)
    if parent is None:
        raise HTTPException(status_code=422, detail=f"parent view {parent_id!r} does not exist")
    seen, cursor = set(), parent
    while cursor is not None:
        if cursor.get("id") == view.get("id"):
            raise HTTPException(status_code=422, detail="a view cannot sit inside itself (parent cycle)")
        if cursor.get("id") in seen:
            break
        seen.add(cursor.get("id"))
        cursor = _view(data, cursor.get("parent_id")) if cursor.get("parent_id") else None
    if parent.get("sheet_id") == view.get("sheet_id") and not _rect_inside(view["rect"], parent["rect"]):
        raise HTTPException(status_code=422, detail="the view's rectangle must lie inside its parent's on the same sheet")


def _check_children(data: dict, view: dict) -> None:
    for child in data.get("views", []):
        if child.get("parent_id") == view["id"] and child.get("sheet_id") == view.get("sheet_id") \
                and not _rect_inside(child["rect"], view["rect"]):
            raise HTTPException(status_code=422, detail=f"view {child['id']!r} would fall outside this view's rectangle")


# ── links ────────────────────────────────────────────────────────────────────────────────────────────────────────
def _link_key(from_sheet_id: str, label: str, rect) -> str:
    rounded = [[round(rect[0][0], 3), round(rect[0][1], 3)], [round(rect[1][0], 3), round(rect[1][1], 3)]]
    return json.dumps([from_sheet_id, label, rounded])


def _link_id(key: str) -> str:
    return "lnk-" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]


def _target_view(data: dict, sheet_no: str, detail_no: str) -> dict | None:
    """The view a mark points at: same sheet and detail number; of several, the lowest n (the first one drawn)."""
    sheet, detail = _norm_sheet_no(sheet_no), _norm_detail_no(detail_no)
    hits = [v for v in data.get("views", []) if _norm_sheet_no(v.get("sheet_no")) == sheet and sheet
            and _norm_detail_no(v.get("detail_no")) == detail]
    return min(hits, key=lambda v: (_id_n(v.get("id")), v.get("id"))) if hits else None


def _resolve_link(data: dict, link: dict, sheet_numbers: dict | None) -> bool:
    """Set the link's status and target; True if anything changed. Without the project's sheet numbers a link with
    no view stays as it was, except that a link whose view is gone becomes unresolved."""
    before = (link.get("status"), link.get("target_view_id"))
    target = _target_view(data, link.get("target_sheet_no"), link.get("target_detail_no"))
    if target is not None:
        link["status"], link["target_view_id"] = "resolved", target["id"]
    else:
        link["target_view_id"] = None
        if sheet_numbers is not None:
            known = {_norm_sheet_no(k) for k in sheet_numbers}
            link["status"] = "unresolved" if _norm_sheet_no(link.get("target_sheet_no")) in known else "not_in_package"
        elif link.get("status") not in ("unresolved", "not_in_package"):
            link["status"] = "unresolved"
    return (link.get("status"), link.get("target_view_id")) != before


def _relink(data: dict, sheet_numbers: dict | None = None) -> None:
    for link in data.get("links", []):
        _resolve_link(data, link, sheet_numbers)


def _sheet_numbers_or_none(project_id: str) -> dict | None:
    try:
        return _detect().project_sheet_numbers(project_id) or {}
    except DetectUnavailable:
        return None
    except Exception:   # noqa: BLE001 - an unreadable index leaves statuses as they were
        log.info("detail views: sheet numbers unavailable for %s", project_id, exc_info=True)
        return None


def _upsert_link(data: dict, *, from_sheet_id: str, from_rect, label: str, sheet_no: str, detail_no: str,
                 source: str) -> tuple[dict, str]:
    """(link, "created" | "updated" | "same"), keyed by (from_sheet_id, label, rect to 3 decimals)."""
    key = _link_key(from_sheet_id, label, from_rect)
    lid = _link_id(key)
    link = next((lk for lk in data.get("links", []) if lk.get("id") == lid), None)
    fields = {"from_sheet_id": from_sheet_id, "from_rect": from_rect, "label": label,
              "target_sheet_no": sheet_no, "target_detail_no": detail_no}
    if link is None:
        link = {"id": lid, **fields, "target_view_id": None, "status": "unresolved", "source": source}
        data.setdefault("links", []).append(link)
        return link, "created"
    changed = any(link.get(k) != v for k, v in fields.items())
    link.update(fields)
    return link, "updated" if changed else "same"


# ── summary ──────────────────────────────────────────────────────────────────────────────────────────────────────
def category_for(cond: dict | None, label: str = "") -> str:
    """The condition's trade as a display name; without a trade, keyword rules on its tag and name."""
    cond = cond or {}
    trade = str(cond.get("trade") or "").strip().lower()
    if trade:
        if trade in TRADE_NAMES:
            return TRADE_NAMES[trade]
        try:
            import trade_catalog
            return trade_catalog.label_for(trade) or trade.capitalize()
        except Exception:   # noqa: BLE001 - the catalog is a nicety
            return trade.capitalize()
    text = " ".join(str(cond.get(k) or "") for k in ("finish_tag", "name", "description", "item")) + " " + label
    text = " ".join(text.lower().split())
    for name, rule in CATEGORY_RULES:
        if rule.search(text):
            return name
    return "Other"


def _shapes_in(view: dict, shapes: list[dict]) -> list[dict]:
    out = []
    for s in shapes:
        if not isinstance(s, dict) or s.get("sheet_id") != view.get("sheet_id"):
            continue
        c = _centroid(s.get("verts_norm"))
        if c is not None and _inside_point(view["rect"], *c):
            out.append(s)
    return out


def _bucket(shapes: list[dict]) -> dict:
    """{condition_id: set(physical ids)}: a physical item (the shape's label, else its id) once per type."""
    out: dict = {}
    for s in shapes:
        pid = str(s.get("label") or "").strip() or str(s.get("id") or "")
        if pid:
            out.setdefault(s.get("condition_id") or "", set()).add(pid)
    return out


def _merge(into: dict, other: dict) -> dict:
    for key, ids in other.items():
        into.setdefault(key, set()).update(ids)
    return into


def _render(bucket: dict, conds: dict) -> dict:
    groups: dict = {}
    for cid, ids in bucket.items():
        cond = conds.get(cid) if cid else None
        label = str((cond or {}).get("finish_tag") or "").strip() or ("(no condition)" if not cid else cid)
        try:
            multiplier = int((cond or {}).get("multiplier") or 1)
        except (TypeError, ValueError):
            multiplier = 1
        groups.setdefault(category_for(cond), []).append(
            {"label": label, "condition_id": cid or None, "count": len(ids), "multiplier": multiplier, "ids": sorted(ids)})
    out = []
    for name in sorted(groups):
        types = sorted(groups[name], key=lambda t: (t["label"].lower(), t["condition_id"] or ""))
        out.append({"category": name, "count": sum(t["count"] for t in types), "types": types})
    return {"count": sum(g["count"] for g in out), "groups": out}


def _sub_views(data: dict, view: dict) -> list[tuple[dict, str]]:
    """(view, "child" | "link"): views nested in this one, then the views its resolved marks point to."""
    out, seen = [], {view["id"]}
    for v in data.get("views", []):
        if v["id"] in seen:
            continue
        if v.get("parent_id") == view["id"] or (v.get("sheet_id") == view.get("sheet_id") and _rect_inside(v["rect"], view["rect"])):
            out.append((v, "child"))
            seen.add(v["id"])
    for link in data.get("links", []):
        if link.get("from_sheet_id") != view.get("sheet_id") or not _inside_point(view["rect"], *_centre(link["from_rect"])):
            continue
        target = _view(data, link.get("target_view_id")) if link.get("status") == "resolved" else None
        if target is not None and target["id"] not in seen:
            out.append((target, "link"))
            seen.add(target["id"])
    return out


def _walk(data: dict, view: dict, shapes: list[dict], conds: dict, path: tuple, depth: int) -> tuple[dict, dict, list]:
    """(own bucket, total bucket, sub_items) for one view. A view already on the path is not expanded again, and
    nothing deeper than MAX_DEPTH is, so a mark that points back up the tree cannot loop."""
    own = _bucket(_shapes_in(view, shapes))
    total = _merge({}, own)
    items = []
    if depth >= MAX_DEPTH:
        return own, total, items
    for sub, via in _sub_views(data, view):
        if sub["id"] in path:
            continue
        _own, sub_total, sub_items = _walk(data, sub, shapes, conds, path + (sub["id"],), depth + 1)
        _merge(total, sub_total)
        items.append({"view_id": sub["id"], "title": sub.get("title") or "", "sheet_no": sub.get("sheet_no"),
                      "detail_no": sub.get("detail_no") or "", "via": via, "summary": _render(sub_total, conds),
                      "sub_items": sub_items})
    return own, total, items


def summarize(data: dict, view: dict, ann: dict) -> dict:
    shapes = [s for s in ann.get("shapes") or [] if isinstance(s, dict)]
    conds = {c.get("id"): c for c in ann.get("conditions") or [] if isinstance(c, dict) and c.get("id")}
    own, total, items = _walk(data, view, shapes, conds, (view["id"],), 0)
    unresolved = [{"label": lk.get("label"), "status": lk.get("status")} for lk in data.get("links", [])
                  if lk.get("from_sheet_id") == view.get("sheet_id") and lk.get("status") != "resolved"
                  and _inside_point(view["rect"], *_centre(lk["from_rect"]))]
    return {"view": view, "total": _render(total, conds), "own": _render(own, conds), "sub_items": items,
            "not_marked": list(view.get("not_marked") or []), "unresolved_links": unresolved}


# ── routes ───────────────────────────────────────────────────────────────────────────────────────────────────────
@router.get("")
def list_views(project_id: str, request: Request) -> dict:
    """The views and links, and the state of the automatic detail map. A set never mapped (or whose PDFs changed since)
    starts mapping in the background here (detail_views_auto; off where background reads are off)."""
    _require(project_id, current_user(request), "read")
    data = load(project_id)
    auto = _auto()
    if auto is not None:
        try:
            auto.maybe_start(project_id, data)
        except Exception:   # noqa: BLE001 - the list still answers
            log.info("detail views: detail map not started for %s", project_id, exc_info=True)
    return {"views": data["views"], "links": data["links"],
            "auto_map": auto.status(project_id, data) if auto is not None else {"state": "unavailable"}}


def _auto():
    try:
        import detail_views_auto
        _detect()
        return detail_views_auto
    except (ImportError, DetectUnavailable):
        return None


class BuildBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    force: bool = False


@router.get("/build")
def build_status(project_id: str, request: Request) -> dict:
    """The automatic detail map's state: running (sheets read so far) or the last pass's counts."""
    _require(project_id, current_user(request), "read")
    auto = _auto()
    if auto is None:
        return {"state": "unavailable"}
    return auto.status(project_id, load(project_id))


@router.post("/build")
def build_map(project_id: str, request: Request, body: BuildBody | None = None) -> dict:
    """Map every titled detail of the set to a view and link every printed mark, in the background. Views drawn by a
    person, and auto views a person edited, are kept (``force`` re-reads the edited auto views). Poll GET /build."""
    user = current_user(request)
    _require(project_id, user, "edit")
    auto = _auto()
    if auto is None:
        _detect_or_503()
        raise HTTPException(status_code=503, detail="The detail map is not available in this build.")
    auto.start(project_id, force=bool(body and body.force))
    return auto.status(project_id)


class CreateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sheet_id: str = Field(min_length=1, max_length=512)
    rect: list[list[float]]
    title: str = Field(default="", max_length=200)
    detail_no: str = Field(default="", max_length=8)
    kind: Literal["building", "floor", "unit", "room", "assembly", "detail"] = "detail"
    parent_id: str | None = Field(default=None, max_length=300)
    id: str | None = Field(default=None, max_length=300)


@router.post("")
def create_view(project_id: str, body: CreateBody, request: Request) -> dict:
    """A new view. The sheet number comes from the plan index through the text reader; without one (or without the
    reader) the id names the page instead (``p53``). The id is built by the rule unless a valid unused one is given."""
    user = current_user(request)
    _require(project_id, user, "edit")
    rect = norm_rect(body.rect)
    detail_no = _check_detail_no(body.detail_no)
    sheet_no = None
    try:
        sheet_no = _detect().sheet_number(project_id, body.sheet_id)
    except DetectUnavailable:
        pass
    except Exception:   # noqa: BLE001 - an unreadable index leaves the page number in the id
        log.info("detail views: sheet number unreadable for %s %s", project_id, body.sheet_id, exc_info=True)
    sheet_numbers = _sheet_numbers_or_none(project_id)
    with project_write_lock(project_id):
        data = load(project_id)
        if body.id:
            if not ID_RE.match(body.id):
                raise HTTPException(status_code=422, detail="id does not follow the detail view id rule")
            if _view(data, body.id) is not None:
                raise HTTPException(status_code=409, detail=f"view {body.id!r} already exists")
            vid = body.id
        else:
            vid = build_id(data, body.sheet_id, sheet_no, detail_no, body.title, body.kind)
        now = _now()
        view = {"id": vid, "sheet_id": body.sheet_id, "sheet_no": sheet_no, "rect": rect, "title": body.title.strip(),
                "detail_no": detail_no, "kind": body.kind, "parent_id": body.parent_id or None, "not_marked": [],
                "created_by": _actor(user), "created_at": now, "updated_at": now}
        _check_parent(data, view)
        data["views"].append(view)
        _relink(data, sheet_numbers)
        _audit(data, user, "create_view", vid)
        _save(project_id, data)
    return view


class PatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rect: list[list[float]] | None = None
    title: str | None = Field(default=None, max_length=200)
    detail_no: str | None = Field(default=None, max_length=8)
    kind: Literal["building", "floor", "unit", "room", "assembly", "detail"] | None = None
    parent_id: str | None = Field(default=None, max_length=300)
    not_marked: list[str] | None = Field(default=None, max_length=500)


@router.patch("/{vid}")
def update_view(project_id: str, vid: str, body: PatchBody, request: Request) -> dict:
    """Change a view in place; its id never changes (links, notes and history name it). ``parent_id: null`` clears
    the parent."""
    user = current_user(request)
    _require(project_id, user, "edit")
    given = body.model_fields_set
    with project_write_lock(project_id):
        data = load(project_id)
        view = _view(data, vid)
        if view is None:
            raise HTTPException(status_code=404, detail=f"no detail view {vid!r}")
        updated = dict(view)
        if "rect" in given and body.rect is not None:
            updated["rect"] = norm_rect(body.rect)
        if "title" in given and body.title is not None:
            updated["title"] = body.title.strip()
        if "detail_no" in given:
            updated["detail_no"] = _check_detail_no(body.detail_no)
        if "kind" in given and body.kind is not None:
            updated["kind"] = body.kind
        if "parent_id" in given:
            updated["parent_id"] = body.parent_id or None
        if "not_marked" in given:
            updated["not_marked"] = [str(x).strip()[:200] for x in body.not_marked or [] if str(x).strip()]
        _check_parent(data, updated)
        _check_children(data, updated)
        if updated.get("source") == "auto" and any(updated.get(k) != view.get(k) for k in ("rect", "title", "detail_no", "kind")):
            updated["edited"] = True     # a person's correction: the detail map never reads this view again
        updated["updated_at"] = _now()
        view.clear()
        view.update(updated)
        if "detail_no" in given:
            _relink(data, _sheet_numbers_or_none(project_id))
        _audit(data, user, "update_view", vid)
        _save(project_id, data)
    return view


@router.delete("/{vid}")
def delete_view(project_id: str, vid: str, request: Request) -> dict:
    """Remove a view. Marks that pointed at it stay and become unresolved (a link is never deleted for that); views
    nested in it lose their parent rather than disappearing with it."""
    user = current_user(request)
    _require(project_id, user, "edit")
    with project_write_lock(project_id):
        data = load(project_id)
        if _view(data, vid) is None:
            raise HTTPException(status_code=404, detail=f"no detail view {vid!r}")
        data["views"] = [v for v in data["views"] if v.get("id") != vid]
        for v in data["views"]:
            if v.get("parent_id") == vid:
                v["parent_id"] = None
        _relink(data, None)
        _audit(data, user, "delete_view", vid)
        _save(project_id, data)
    return {"deleted": vid}


@router.get("/resolve")
def resolve_view(project_id: str, request: Request, sheet_no: str = Query(..., max_length=20),
                 detail_no: str = Query("", max_length=8)) -> dict:
    _require(project_id, current_user(request), "read")
    view = _target_view(load(project_id), sheet_no, detail_no)
    if view is None:
        raise HTTPException(status_code=404, detail=f"no detail view {detail_no}/{sheet_no}")
    return {"view": view}


@router.get("/{vid}/summary")
def view_summary(project_id: str, vid: str, request: Request) -> dict:
    _require(project_id, current_user(request), "read")
    data = load(project_id)
    view = _view(data, vid)
    if view is None:
        raise HTTPException(status_code=404, detail=f"no detail view {vid!r}")
    return summarize(data, view, _read_annotations(project_id))


class SuggestBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sheet_id: str = Field(min_length=1, max_length=512)
    rect: list[list[float]]


@router.post("/suggest")
def suggest_view(project_id: str, body: SuggestBody, request: Request) -> dict:
    """What the drawing's own text says about a rectangle: the detail number and title printed in it, and the id a
    view drawn there would get. A read: nothing is saved."""
    _require(project_id, current_user(request), "read")
    det = _detect_or_503()
    rect = norm_rect(body.rect)
    words = det.sheet_words(project_id, body.sheet_id) or []
    found = det.suggest_from_words(words, rect) or {}
    sheet_no = det.sheet_number(project_id, body.sheet_id)
    detail_no = str(found.get("detail_no") or "").strip()
    if not DETAIL_NO_RE.match(detail_no):
        detail_no = ""
    title = str(found.get("title") or "").strip()
    return {"sheet_no": sheet_no, "detail_no": detail_no, "title": title,
            "suggested_id": build_id(load(project_id), body.sheet_id, sheet_no, detail_no, title, "detail"),
            "words": found.get("words") or [], "confidence": found.get("confidence") or 0}


class LinkBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_sheet_id: str = Field(min_length=1, max_length=512)
    from_rect: list[list[float]]
    target_sheet_no: str = Field(min_length=1, max_length=20)
    target_detail_no: str = Field(default="", max_length=8)
    label: str | None = Field(default=None, max_length=60)


@router.post("/links")
def create_link(project_id: str, body: LinkBody, request: Request) -> dict:
    """A detail mark linked by hand. The same mark (sheet, label, place) twice is one link."""
    user = current_user(request)
    _require(project_id, user, "edit")
    rect = norm_rect(body.from_rect, "from_rect")
    sheet_no = " ".join(body.target_sheet_no.upper().split())
    detail_no = _check_detail_no(body.target_detail_no)
    label = (body.label or "").strip() or f"{detail_no}/{sheet_no}"
    sheet_numbers = _sheet_numbers_or_none(project_id)
    with project_write_lock(project_id):
        data = load(project_id)
        link, _how = _upsert_link(data, from_sheet_id=body.from_sheet_id, from_rect=rect, label=label,
                                  sheet_no=sheet_no, detail_no=detail_no, source="manual")
        _resolve_link(data, link, sheet_numbers)
        _audit(data, user, "link", link["id"])
        _save(project_id, data)
    return link


class AutolinkBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sheet_ids: list[str] | None = Field(default=None, max_length=5000)


def _all_sheet_ids(project_id: str, sheet_numbers: dict) -> list[str]:
    ids = {str(s) for s in (sheet_numbers or {}).values() if s}
    try:
        import overlap_api
        ids |= set(overlap_api._plan_rows(project_id))
    except Exception:   # noqa: BLE001 - no plan index: the sheets the text reader and the canvas know
        log.info("detail views: plan index unavailable for %s", project_id, exc_info=True)
    try:
        ids |= {str(s.get("sheet_id")) for s in _read_annotations(project_id).get("sheets") or []
                if isinstance(s, dict) and s.get("sheet_id")}
    except HTTPException:
        pass
    return sorted(ids)


@router.post("/autolink")
def autolink(project_id: str, request: Request, body: AutolinkBody | None = None) -> dict:
    """Read every detail mark printed on the sheets and link each to its view. Idempotent: a mark already linked is
    updated in place, never duplicated; every link's status is checked again (a view drawn since resolves it)."""
    user = current_user(request)
    _require(project_id, user, "edit")
    _detect_or_503()
    return autolink_sheets(project_id, body.sheet_ids if body is not None else None, user)


def autolink_sheets(project_id: str, sheet_ids: list[str] | None, user: dict) -> dict:
    """The autolink pass itself (the route and the background detail map both run it): every sheet when
    ``sheet_ids`` is None."""
    det = _detect()
    sheet_numbers = det.project_sheet_numbers(project_id) or {}
    wanted = sheet_ids if sheet_ids is not None else _all_sheet_ids(project_id, sheet_numbers)
    found: list[tuple[str, dict]] = []
    scanned, failed = 0, []
    wanted = list(dict.fromkeys(str(s) for s in wanted if s))
    prewarm = getattr(det, "prewarm_words", None)
    if prewarm is not None:   # one open per PDF for the whole pass (per-sheet reads reopen a large set every page)
        try:
            prewarm(project_id, wanted)
        except Exception:   # noqa: BLE001 - the per-sheet reads below still run and report their own failures
            log.info("detail views: prewarm failed for %s", project_id, exc_info=True)
    for sid in wanted:   # the PDF reads happen outside the write lock
        try:
            refs = det.find_detail_refs(det.sheet_words(project_id, sid) or []) or []
        except Exception:   # noqa: BLE001 - one unreadable sheet does not stop the others
            log.info("detail views: marks unreadable on %s %s", project_id, sid, exc_info=True)
            failed.append(sid)
            continue
        scanned += 1
        found.extend((sid, ref) for ref in refs if isinstance(ref, dict))
    created = updated = 0
    with project_write_lock(project_id):
        data = load(project_id)
        before = {lk.get("id"): (lk.get("status"), lk.get("target_view_id")) for lk in data["links"]}
        touched = set()
        for sid, ref in found:
            sheet_no = " ".join(str(ref.get("sheet_no") or "").upper().split())
            detail_no = str(ref.get("detail_no") or "").strip()
            if not sheet_no or not DETAIL_NO_RE.match(detail_no):
                continue
            try:
                rect = norm_rect(ref.get("rect"), "mark")
            except HTTPException:
                continue
            label = str(ref.get("label") or "").strip() or f"{detail_no}/{sheet_no}"
            link, how = _upsert_link(data, from_sheet_id=sid, from_rect=rect, label=label, sheet_no=sheet_no,
                                     detail_no=detail_no, source="autolink")
            if how == "created":
                created += 1
            elif how == "updated":
                touched.add(link["id"])
        _relink(data, sheet_numbers)
        for lk in data["links"]:
            if lk["id"] in before and before[lk["id"]] != (lk.get("status"), lk.get("target_view_id")):
                touched.add(lk["id"])
        updated = len(touched)
        _audit(data, user, "autolink", "autolink")
        data["audit"][-1].update(created=created, updated=updated, scanned_sheets=scanned)
        _save(project_id, data)
    return {"created": created, "updated": updated, "links": data["links"], "scanned_sheets": scanned,
            "failed_sheets": failed}
