"""Detail Views, mapped by themselves: every titled detail of the set becomes a view, every printed mark a link.

The autolink pass (detail_views.autolink) reads the marks on the plans ("3B" over "A853"), but a mark only resolves
when a view exists for its detail, and views were drawn by hand. This module draws them from the drawing's own text:

* each sheet's titled views come from the upstream reader (project_record.details: ``phrases`` → ``views`` →
  ``view_columns``): the bubble number and the title printed over the scale ("3B  KITCHEN TYPE ISLAND 2 - ELEVATION 1"
  over 1/2" = 1'-0"), and the column of the sheet the view sits in;
* a view's rectangle is its CELL on the sheet's grid: its column across, from the title row above (or the top of the
  sheet) down to just under its own title and scale; then trimmed to the ink drawn in that cell (the page rendered
  small, free, no OCR) so neighbouring views do not touch. A cell whose ink cannot be read stays the cell;
* the whole set is read in the background, one open of each PDF; the views land in batches so the panel shows the
  progress, then the marks are linked (detail_views.autolink_sheets) and every link resolved again.

Hand work is never touched: a view drawn by a person (any view without ``source: "auto"``) for the same sheet and
detail is kept and no auto view is added beside it; an auto view a person edited (``edited: true``) is kept as edited.
Running again is idempotent: the same sheet and detail updates the same view (its id never changes).

Nothing here counts anything: a view is a place to navigate to and to sum what people and agents marked inside it.
"""
from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
from pathlib import Path

log = logging.getLogger(__name__)

BATCH = 10                 # sheets per write: the panel sees progress, the write lock is held briefly
TOP_MARGIN = 0.01          # a view in the first row starts this far below the sheet's top edge
TITLE_PAD_H = 3.4          # the cell ends this many title heights under the title's top line (title + scale under it)
INK_PAD = 0.004            # the trimmed box keeps this margin around its ink
MIN_INK_SHARE = 0.03       # ink covering less of the cell than this is a misread: keep the cell
INK_PX = 1200              # the page is rendered this many pixels wide to find each view's ink (~0.1% of the width)
INK_LEVEL = 200            # a grey level under this is ink
EDGE_PX = 2                # pixels along a cell's edge that are not read (the neighbour's last row)

_RUNNING: set[str] = set()
_PROGRESS: dict[str, dict] = {}
_GUARD = threading.Lock()


def enabled() -> bool:
    """Off on request (OTP_FORK_DETAIL_MAP=0) and wherever background reads are off (the test suite sets that)."""
    return os.environ.get("OTP_FORK_DETAIL_MAP", "1") != "0" and os.environ.get("OTP_OS_READ_BACKGROUND", "1") != "0"


# ── one sheet: titled views and their cells (pure) ───────────────────────────────────────────────────────────────
def _overlaps(a0: float, a1: float, b0: float, b1: float) -> bool:
    return min(a1, b1) - max(a0, b0) > 0.005


def _bottom(c: dict) -> float:
    """Where a view's cell ends: under its title and the scale printed below it."""
    h = max(float(c.get("h") or (c["bbox"][3] - c["bbox"][1])), 0.002)
    return min(1 - TOP_MARGIN, max(c["bbox"][3], c["bbox"][1] + TITLE_PAD_H * h))


def views_from_words(words: list[dict]) -> list[dict]:
    """The titled views printed on one sheet, from its normalized words ({text, x0, y0, x1, y1}):
    [{detail_no, title, scale, rect: [[x0, y0], [x1, y1]], title_rect}], top to bottom, left to right. A view with no
    bubble number keeps ``detail_no: ""`` (the upstream reader accepts it only when its title names a view)."""
    from project_record import details
    items = [(str(w["text"]), float(w["x0"]), float(w["y0"]), float(w["x1"]), float(w["y1"]))
             for w in words or [] if str(w.get("text") or "").strip() and float(w["x1"]) >= float(w["x0"])
             and float(w["y1"]) > float(w["y0"])]
    if not items:
        return []
    found = details.views(details.phrases(items))
    cols = details.view_columns([{**v, "ref": v.get("n") or ""} for v in found])
    right_edge = details.TITLE_BLOCK_X
    out, seen = [], set()
    for c in cols:
        bx0, by0, bx1, by1 = c["bbox"]
        x0 = max(TOP_MARGIN, min(c["x0"], bx0 - 0.002))
        x1 = min(max(c["x1"], bx1 + 0.002), right_edge if bx1 <= right_edge else 1 - TOP_MARGIN)
        # the title row above in the same column (its title and scale) ends this view's cell at the top
        above = [_bottom(o) for o in cols if o is not c and o["bbox"][3] < by0 - 0.01
                 and _overlaps(x0, x1, o["x0"], o["x1"])]
        y0 = max(above) + 0.002 if above else TOP_MARGIN
        y1 = _bottom(c)
        if x1 - x0 < 0.01 or y1 - y0 < 0.01:
            continue
        detail_no = str(c.get("n") or "").strip().upper()
        key = (detail_no,) if detail_no else ("", " ".join(c["title"].split()).upper())
        if key in seen:      # one bubble number per sheet: the first (top-most) reading wins
            continue
        seen.add(key)
        title = re.sub(r"\s+([-–—])(?=\S)", r" \1 ", " ".join(c["title"].split()))   # "2 -ELEVATION" → "2 - ELEVATION"
        out.append({"detail_no": detail_no, "title": title, "scale": c.get("scale") or "",
                    "rect": [[round(x0, 5), round(y0, 5)], [round(x1, 5), round(y1, 5)]],
                    "title_rect": [[round(bx0, 5), round(by0, 5)], [round(bx1, 5), round(by1, 5)]]})
    return out


def trim_to_ink(view: dict, mask) -> list[list[float]]:
    """The view's cell shrunk to the ink inside it, padded. ``mask`` is the page rendered small, as a 2-D boolean
    array (True = ink, visual frame, row 0 at the top). A row or column inked across nearly the whole cell (a sheet
    border, a grid line between views) is not the view's drawing. Too little ink (a misread) keeps the cell."""
    (cx0, cy0), (cx1, cy1) = view["rect"]
    if mask is None or getattr(mask, "size", 0) == 0:
        return view["rect"]
    import numpy as np
    H, W = mask.shape
    # 2 px inside the cell: its edge pixels hold the neighbour's last row (a scale line, a frame line)
    px0, px1 = max(0, int(np.ceil(cx0 * W)) + EDGE_PX), min(W, int(cx1 * W) - EDGE_PX)
    py0, py1 = max(0, int(np.ceil(cy0 * H)) + EDGE_PX), min(H, int(cy1 * H) - EDGE_PX)
    if px1 - px0 < 3 or py1 - py0 < 3:
        return view["rect"]
    sub = mask[py0:py1, px0:px1].copy()
    sub[sub.mean(axis=1) > 0.9, :] = False      # border / grid rows
    sub[:, sub.mean(axis=0) > 0.9] = False      # border / grid columns
    rows, cols = np.flatnonzero(sub.any(axis=1)), np.flatnonzero(sub.any(axis=0))
    (tx0, ty0), (tx1, ty1) = view["title_rect"]
    if not len(rows) or not len(cols):
        return view["rect"]
    bx0 = min(tx0, (px0 + cols[0]) / W)
    bx1 = max(tx1, (px0 + cols[-1] + 1) / W)
    by0 = min(ty0, (py0 + rows[0]) / H)
    by1 = max(ty1, (py0 + rows[-1] + 1) / H)
    if (bx1 - bx0) * (by1 - by0) < MIN_INK_SHARE * (cx1 - cx0) * (cy1 - cy0):
        return view["rect"]
    box = [[max(cx0, bx0 - INK_PAD), max(cy0, by0 - INK_PAD)], [min(cx1, bx1 + INK_PAD), min(cy1, by1 + INK_PAD)]]
    return [[round(box[0][0], 5), round(box[0][1], 5)], [round(box[1][0], 5), round(box[1][1], 5)]]


# ── reading the set ──────────────────────────────────────────────────────────────────────────────────────────────
def _ink_mask(page):
    """The page rendered small (INK_PX wide, visual frame) as a boolean ink mask; None when it cannot be rendered.
    A raster, not the vector paths: an interiors sheet carries up to two million paths (100 s to read one by one), and
    pdfium draws it in a few seconds."""
    import numpy as np
    import pdfdoc
    try:
        W = float(page.rect.width)
        img = pdfdoc.render(page, zoom=INK_PX / W if W > 0 else 0.25).convert("L")
    except Exception:   # noqa: BLE001 - no ink: the views keep their cells
        log.info("detail map: page not rendered", exc_info=True)
        return None
    return np.asarray(img) < INK_LEVEL


def read_sheets(project_id: str, sheet_ids: list[str], on_sheet=None) -> dict[str, list[dict]]:
    """{sheet_id: [view, ...]} for the given sheets: words from the shared cache (detail_views_detect.prewarm_words, one
    open per PDF), the cells from views_from_words, trimmed to each page's ink. ``on_sheet(sheet_id, views)`` is
    called after each sheet (progress). A sheet that cannot be read is left out (and logged), never guessed."""
    import detail_views_detect as det
    import free_reading
    det.prewarm_words(project_id, sheet_ids)
    by_path: dict = {}
    for sid in sheet_ids:
        path, page_index = det._source_path(project_id, sid)
        if page_index >= 0 and path.exists():
            by_path.setdefault(path, []).append((page_index, sid))
    out: dict[str, list[dict]] = {}
    for path, pages in by_path.items():
        with free_reading._open(path) as doc:
            n = doc.page_count
            for page_index, sid in sorted(pages):
                if page_index >= n:
                    continue
                try:
                    words = det.sheet_words(project_id, sid) or []
                    views = views_from_words(words)
                    if views:
                        mask = _ink_mask(doc[page_index])
                        for v in views:
                            v["cell"] = v["rect"]
                            v["rect"] = trim_to_ink(v, mask)
                except Exception:   # noqa: BLE001 - one unreadable sheet does not stop the set
                    log.info("detail map: sheet %s unreadable in %s", sid, project_id, exc_info=True)
                    continue
                out[sid] = views
                if on_sheet is not None:
                    on_sheet(sid, views)
    return out


# ── merging into the record ──────────────────────────────────────────────────────────────────────────────────────
def _key(v: dict) -> tuple:
    import detail_views as dv
    detail = dv._norm_detail_no(v.get("detail_no"))
    return (v.get("sheet_id"), detail) if detail else (v.get("sheet_id"), "", dv.slug(v.get("title")))


def merge_sheet(data: dict, sheet_id: str, sheet_no: str | None, found: list[dict], *, force: bool = False) -> dict:
    """Put one sheet's read views into the record (in place). Returns {created, updated, kept, removed}.

    * a person's view (no ``source: "auto"``) with the same sheet and detail: kept, nothing added beside it;
    * an auto view a person edited: kept (``force`` re-reads it);
    * an auto view still printed: updated in place (rect, title, scale), its id unchanged;
    * an auto view no longer printed on this sheet (and not edited): removed, its links become unresolved."""
    import detail_views as dv
    stats = {"created": 0, "updated": 0, "kept": 0, "removed": 0}
    now = dv._now()
    on_sheet = [v for v in data["views"] if v.get("sheet_id") == sheet_id]
    by_key: dict = {}
    for v in on_sheet:
        by_key.setdefault(_key(v), []).append(v)
    wanted = set()
    for f in found:
        if f["detail_no"] and not dv.DETAIL_NO_RE.match(f["detail_no"]):
            # a bubble the id rule cannot carry (H-3, A12): the number stays readable in the title, no link targets it
            f = {**f, "title": f"{f['detail_no']} {f['title']}", "detail_no": ""}
        rec = {"sheet_id": sheet_id, "detail_no": f["detail_no"], "title": f["title"]}
        k = _key(rec)
        wanted.add(k)
        have = by_key.get(k) or []
        if any(v.get("source") != "auto" for v in have):
            stats["kept"] += 1
            continue
        auto = have[0] if have else None
        if auto is not None and auto.get("edited") and not force:
            stats["kept"] += 1
            continue
        keep_no = (auto or {}).get("sheet_no")
        fields = {"rect": f["rect"], "title": f["title"], "scale": f.get("scale") or "", "sheet_no": sheet_no or keep_no}
        if auto is not None:
            changed = any(auto.get(key) != val for key, val in fields.items()) or auto.get("edited")
            auto.update(fields)
            auto["edited"] = False
            if changed:
                auto["updated_at"] = now
                stats["updated"] += 1
            continue
        vid = dv.build_id(data, sheet_id, sheet_no, f["detail_no"], f["title"], "detail")
        data["views"].append({"id": vid, "sheet_id": sheet_id, "sheet_no": sheet_no, **fields, "detail_no": f["detail_no"],
                              "kind": "detail", "parent_id": None, "not_marked": [], "source": "auto", "edited": False,
                              "created_by": "agent", "created_at": now, "updated_at": now})
        stats["created"] += 1
    gone = {v["id"] for v in on_sheet if v.get("source") == "auto" and not v.get("edited") and _key(v) not in wanted
            and not any(o.get("parent_id") == v["id"] for o in data["views"])}
    if gone:
        data["views"] = [v for v in data["views"] if v["id"] not in gone]
        stats["removed"] = len(gone)
    return stats


# ── the background job ───────────────────────────────────────────────────────────────────────────────────────────
def source_fingerprint(project_id: str) -> str:
    """The project's source PDFs (name, size, mtime): a new or replaced upload changes it and maps the set again."""
    import store
    src = Path(store.PROJECTS_DIR) / project_id / "source"
    parts = []
    try:
        for p in sorted(src.glob("*.pdf")):
            st = p.stat()
            parts.append(f"{p.name}:{st.st_size}:{st.st_mtime_ns}")
    except OSError:
        return ""
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:16] if parts else ""


def status(project_id: str, data: dict | None = None) -> dict:
    """The map's state: the live progress of a running pass, else the last finished pass from the record."""
    with _GUARD:
        live = dict(_PROGRESS.get(project_id) or {})
    if live.get("state") in ("running", "linking"):
        return live
    if data is None:
        import detail_views as dv
        try:
            data = dv.load(project_id)
        except Exception:   # noqa: BLE001
            data = {}
    return dict((data or {}).get("auto_map") or live or {"state": "never"})


def _set(project_id: str, **kw) -> None:
    with _GUARD:
        _PROGRESS.setdefault(project_id, {}).update(kw)


SYSTEM_USER = {"name": "Detail map", "role": "system"}


def build(project_id: str, *, force: bool = False, sheet_ids: list[str] | None = None) -> dict:
    """Map the set now (synchronous; the thread in ``start`` runs this). Returns the finished state."""
    import detail_views as dv
    from project_lock import project_write_lock
    det = dv._detect()
    started = dv._now()
    t0 = time.monotonic()
    sheet_numbers = det.project_sheet_numbers(project_id) or {}
    number_of = {str(sid): str(no) for no, sid in sheet_numbers.items() if sid}
    wanted = list(dict.fromkeys(sheet_ids or dv._all_sheet_ids(project_id, sheet_numbers)))
    fingerprint = source_fingerprint(project_id)
    _set(project_id, state="running", sheets_total=len(wanted), sheets_done=0, views_created=0, views_updated=0,
         views_removed=0, views_kept=0, started_at=started, finished_at=None, error=None)
    pending: list[tuple[str, list[dict]]] = []
    totals = {"created": 0, "updated": 0, "kept": 0, "removed": 0}

    def flush():
        if not pending:
            return
        with project_write_lock(project_id):
            data = dv.load(project_id)
            for sid, views in pending:
                stats = merge_sheet(data, sid, number_of.get(sid), views, force=force)
                for k, v in stats.items():
                    totals[k] += v
            dv._relink(data, sheet_numbers)
            dv._audit(data, SYSTEM_USER, "detail_map_batch", f"{len(pending)} sheets")
            dv._save(project_id, data)
        pending.clear()
        _set(project_id, views_created=totals["created"], views_updated=totals["updated"],
             views_removed=totals["removed"], views_kept=totals["kept"])

    done = [0]

    def on_sheet(sid, views):
        pending.append((sid, views))
        done[0] += 1
        _set(project_id, sheets_done=done[0])
        if len(pending) >= BATCH:
            flush()

    try:
        read_sheets(project_id, wanted, on_sheet)
        flush()
        _set(project_id, state="linking")
        linked = dv.autolink_sheets(project_id, wanted, SYSTEM_USER)
        with project_write_lock(project_id):
            data = dv.load(project_id)
            links = data.get("links", [])
            state = {"state": "done", "sheets_total": len(wanted), "sheets_done": done[0],
                     "views_created": totals["created"], "views_updated": totals["updated"],
                     "views_removed": totals["removed"], "views_kept": totals["kept"],
                     "views_auto": sum(1 for v in data["views"] if v.get("source") == "auto"),
                     "views_total": len(data["views"]),
                     "links_created": linked.get("created", 0), "links_total": len(links),
                     "links_resolved": sum(1 for lk in links if lk.get("status") == "resolved"),
                     "links_unresolved": sum(1 for lk in links if lk.get("status") == "unresolved"),
                     "links_not_in_package": sum(1 for lk in links if lk.get("status") == "not_in_package"),
                     "failed_sheets": linked.get("failed_sheets", []), "fingerprint": fingerprint,
                     "started_at": started, "finished_at": dv._now(), "seconds": round(time.monotonic() - t0, 1),
                     "error": None}
            data["auto_map"] = state
            dv._audit(data, SYSTEM_USER, "detail_map", "done")
            dv._save(project_id, data)
        _set(project_id, **state)
        return state
    except Exception as error:   # noqa: BLE001 - the views already written stay; the state says what stopped
        log.warning("detail map: stopped for %s", project_id, exc_info=True)
        state = {**status(project_id), "state": "failed", "error": str(error)[:300], "finished_at": dv._now(),
                 "fingerprint": fingerprint}
        _set(project_id, **state)
        try:
            with project_write_lock(project_id):
                data = dv.load(project_id)
                data["auto_map"] = state
                dv._save(project_id, data)
        except Exception:   # noqa: BLE001
            log.info("detail map: state not saved for %s", project_id, exc_info=True)
        return state


def start(project_id: str, *, force: bool = False) -> bool:
    """Run ``build`` in a background thread. True if a pass is running (this one or one already started)."""
    with _GUARD:
        if project_id in _RUNNING:
            return True
        _RUNNING.add(project_id)
        _PROGRESS[project_id] = {"state": "running", "sheets_done": 0, "sheets_total": None,
                                 "started_at": None, "finished_at": None, "error": None}

    def work():
        try:
            build(project_id, force=force)
        finally:
            with _GUARD:
                _RUNNING.discard(project_id)
    threading.Thread(target=work, name=f"detail-map-{project_id}", daemon=True).start()
    return True


def maybe_start(project_id: str, data: dict) -> bool:
    """Start a pass when this set was never mapped or its PDFs changed since (and background reads are on)."""
    if not enabled():
        return False
    with _GUARD:
        if project_id in _RUNNING:
            return True
    last = data.get("auto_map") or {}
    fp = source_fingerprint(project_id)
    if not fp or (last.get("fingerprint") == fp and last.get("state") in ("done", "failed")):
        return False
    return start(project_id)
