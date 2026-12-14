"""Detail Views: detection (docs/detail-views/CONTRACT.md, "Detection module").

A *detail* is both the reference mark printed on a plan (``3B`` stacked over ``A853``, or ``3/A853`` on one line) and
the drawing detail it points to (a bubble number ``3B`` next to a title like ``KITCHEN TYPE ISLAND 2 - ELEVATION 1``).

* ``sheet_words`` reads the sheet's OWN text layer through the free reader (free_reading.sheet_words: pdfdoc words in
  the visual frame, page rotation applied). No OCR, no Plan Indexer. Boxes are fractions of the displayed page, origin
  top-left, y down: the frame of canvas ``verts_norm``. ``size`` is the word box height in points (about the font size).
* ``sheet_number`` / ``project_sheet_numbers`` read the plan index summary (plan_index.summary, the rows overlap_api
  reads): the title-block number the free reader or the Plan Indexer found. Unknown -> None / left out.
* ``suggest_from_words`` and ``find_detail_refs`` are pure: they take word dicts and never open a file.

Horizontal tolerances are measured in character widths of the words involved (a word's width over its letter count),
vertical ones in word heights: normalized words carry no page aspect, and both units stay true on any page size.
"""
from __future__ import annotations

import re
import statistics
import threading
import time
from pathlib import Path

DETAIL_RE = re.compile(r"^\d{1,2}[A-Z]?$")
SHEET_RE = re.compile(r"^[A-Z]{1,3}\d{2,4}[A-Z]?$")
PAIR_RE = re.compile(r"^(?:(?P<d1>\d{1,2}[A-Z]?)/(?P<s1>[A-Z]{1,3}\d{2,4}[A-Z]?)"
                     r"|(?P<s2>[A-Z]{1,3}\d{2,4}[A-Z]?)/(?P<d2>\d{1,2}[A-Z]?))$")
DATE_RE = re.compile(r"^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$")
# a scale note (1/2" = 1'-0", SCALE: 1:50, NTS): never part of a title
SCALE_RE = re.compile(r"""(\d\s*["'])|(^=$)|(^SCALE:?$)|(^N\.?T\.?S\.?$)|(^\d+:\d+$)""", re.I)
STRIP = "()[]{},;:*"

_WORDS_CACHE: dict = {}
_WORDS_LOCK = threading.Lock()
_WORDS_MAX = 600   # a whole set's sheets (Arlington DD: 156) stay warm for an autolink pass
_ROWS_CACHE: dict = {}
ROWS_TTL_S = 60.0


# ── readers ──────────────────────────────────────────────────────────────────────────────────────────────────────────
def _source_path(project_id: str, sheet_id: str) -> tuple[Path, int]:
    """(PDF path, 0-based page) for a sheet id ``"<file>.pdf#<page>"`` (page 1-based; a bare file name is page 1)."""
    import page_tools
    import store
    fname, page = page_tools.parse_key(str(sheet_id))
    return store.PROJECTS_DIR / project_id / "source" / Path(fname).name, page - 1


def sheet_words(project_id: str, sheet_id: str) -> list[dict]:
    """Native PDF words with normalized boxes: {text, x0, y0, x1, y1, size} (0..1, top-left origin, y down, rotation
    applied like the canvas). A scanned sheet (no text layer) has no words. Raises FileNotFoundError for a missing file
    and IndexError for a page outside it (as sheet_image does). Cached per (project, sheet, file version)."""
    import free_reading
    path, page_index = _source_path(project_id, sheet_id)
    if not path.exists():
        raise FileNotFoundError(f"source sheet missing: {path.name}")
    st = path.stat()
    key = (project_id, str(sheet_id), st.st_mtime_ns, st.st_size)
    with _WORDS_LOCK:
        hit = _WORDS_CACHE.get(key)
    if hit is not None:
        return [dict(w) for w in hit]
    if page_index < 0:
        raise IndexError(f"page {page_index + 1} of {path.name}")
    raw, W, H = free_reading.sheet_words(path, page_index)
    out = _normalize(raw, W, H)
    _remember(key, out)
    return [dict(w) for w in out]


def _normalize(raw, W, H) -> list[dict]:
    out = []
    if W > 0 and H > 0:
        for w in raw:
            text = str(w[4]).strip()
            if not text:
                continue
            out.append({"text": text, "x0": round(w[0] / W, 6), "y0": round(w[1] / H, 6),
                        "x1": round(w[2] / W, 6), "y1": round(w[3] / H, 6), "size": round(w[3] - w[1], 2)})
    return out


def _remember(key, words: list[dict]) -> None:
    with _WORDS_LOCK:
        if len(_WORDS_CACHE) >= _WORDS_MAX:
            _WORDS_CACHE.clear()
        _WORDS_CACHE[key] = words


def prewarm_words(project_id: str, sheet_ids) -> int:
    """Fill the word cache for many sheets, opening each source PDF ONCE (free_reading.sheet_words reopens the whole file
    per page: ~1.3 s a page on a 135 MB set, so an autolink over 156 sheets took minutes). Returns the sheets read.
    Missing files and pages outside a file are skipped here; sheet_words reports them when it is asked for one."""
    import free_reading
    by_path: dict = {}
    for sid in sheet_ids:
        path, page_index = _source_path(project_id, sid)
        if page_index < 0 or not path.exists():
            continue
        st = path.stat()
        key = (project_id, str(sid), st.st_mtime_ns, st.st_size)
        with _WORDS_LOCK:
            if key in _WORDS_CACHE:
                continue
        by_path.setdefault(path, []).append((page_index, key))
    read = 0
    for path, pages in by_path.items():
        with free_reading._open(path) as doc:   # one open for every page of this file
            n = doc.page_count
            for page_index, key in pages:
                if page_index >= n:
                    continue
                words, W, H = free_reading._visual_words(doc[page_index])
                _remember(key, _normalize([list(w) for w in words], W, H))
                read += 1
    return read


def _norm_no(value) -> str:
    return " ".join(str(value or "").upper().split())


def _plan_rows(project_id: str) -> list[dict]:
    now = time.monotonic()
    hit = _ROWS_CACHE.get(project_id)
    if hit and now - hit[0] < ROWS_TTL_S:
        return hit[1]
    import plan_index
    rows = list((plan_index.summary(project_id, sheets=True) or {}).get("sheets") or [])
    _ROWS_CACHE[project_id] = (now, rows)
    return rows


def _same_sheet(a: str, b: str) -> bool:
    import page_tools
    return page_tools.parse_key(str(a)) == page_tools.parse_key(str(b))


def sheet_number(project_id: str, sheet_id: str) -> str | None:
    """The printed sheet number (``A853``) of one sheet from the plan index, None when unknown."""
    for row in _plan_rows(project_id):
        if _same_sheet(row.get("sheet_id", ""), sheet_id):
            return _norm_no(row.get("sheet_no")) or None
    return None


def project_sheet_numbers(project_id: str) -> dict[str, str]:
    """{sheet_no: sheet_id} for every sheet whose number is known. A current sheet wins over a superseded one with the
    same number; otherwise the first in index order."""
    out: dict[str, str] = {}
    old: dict[str, str] = {}
    for row in _plan_rows(project_id):
        no = _norm_no(row.get("sheet_no"))
        if not no or not row.get("sheet_id"):
            continue
        target = old if row.get("superseded_by") else out
        target.setdefault(no, row["sheet_id"])
    for no, sid in old.items():
        out.setdefault(no, sid)
    return out


# ── geometry helpers (pure) ──────────────────────────────────────────────────────────────────────────────────────────
def _tok(w: dict) -> str:
    return str(w.get("text", "")).strip().strip(STRIP).upper()


def _h(w: dict) -> float:
    return max(1e-9, float(w["y1"]) - float(w["y0"]))


def _size(w: dict) -> float:
    s = w.get("size")
    return float(s) if s else _h(w)


def _cw(w: dict) -> float:
    """One character's width, normalized x."""
    return max(1e-9, (float(w["x1"]) - float(w["x0"])) / max(1, len(str(w.get("text", "")).strip())))


def _cx(w: dict) -> float:
    return (float(w["x0"]) + float(w["x1"])) / 2


def _cy(w: dict) -> float:
    return (float(w["y0"]) + float(w["y1"])) / 2


def _same_baseline(a: dict, b: dict) -> bool:
    """The boxes share at least half of the smaller one's height (a large bubble number top-aligned with its title
    still counts)."""
    overlap = min(a["y1"], b["y1"]) - max(a["y0"], b["y0"])
    return overlap >= 0.5 * min(_h(a), _h(b))


def _rect(rect) -> tuple[float, float, float, float]:
    """[[x0,y0],[x1,y1]] or [x0,y0,x1,y1] -> (x0, y0, x1, y1) sorted."""
    if rect and len(rect) == 2 and hasattr(rect[0], "__len__"):
        (ax, ay), (bx, by) = rect[0], rect[1]
    else:
        ax, ay, bx, by = rect
    return min(ax, bx), min(ay, by), max(ax, bx), max(ay, by)


def _union(ws: list[dict]) -> list[list[float]]:
    return [[round(min(w["x0"] for w in ws), 6), round(min(w["y0"] for w in ws), 6)],
            [round(max(w["x1"] for w in ws), 6), round(max(w["y1"] for w in ws), 6)]]


def _row_right(words: list[dict], start: dict, max_gap_cw: float) -> list[dict]:
    """Words on start's baseline to its right, left to right, while each gap stays under max_gap_cw char widths."""
    cands = sorted((w for w in words if w is not start and w["x0"] >= start["x0"] and _same_baseline(start, w)
                    and _cx(w) > _cx(start)), key=lambda w: w["x0"])
    run, last = [], start
    for w in cands:
        gap = w["x0"] - last["x1"]
        if gap > max_gap_cw * max(_cw(last), _cw(w)):
            break
        run.append(w)
        last = w
    return run


# ── suggest a detail from the words inside a rectangle ───────────────────────────────────────────────────────────────
def _is_title_word(w: dict) -> bool:
    t = str(w.get("text", "")).strip()
    if not t or SCALE_RE.search(t):
        return False
    return t == t.upper() and any(c.isalnum() for c in t) or t in {"-", "&", "/", "+"}


def _title_run(words: list[dict], bubble: dict) -> list[dict]:
    """The title printed right of the bubble on its baseline: a short gap after the bubble, then words in a row."""
    reach = 4.0 * _cw(bubble)
    first = [w for w in words if w is not bubble and _is_title_word(w) and _same_baseline(bubble, w)
             and 0 <= w["x0"] - bubble["x1"] + 0.5 * _cw(bubble) <= reach + 0.5 * _cw(bubble)]
    if not first:
        return []
    run = [min(first, key=lambda w: w["x0"])]
    for w in _row_right(words, run[0], 2.5):
        if not _is_title_word(w):
            break
        run.append(w)
    while run and str(run[-1]["text"]).strip() in {"-", "&", "/", "+"}:
        run.pop()
    return run if any(any(c.isalpha() for c in str(w["text"])) for w in run) else []


def _title_text(run: list[dict]) -> str:
    return " ".join(str(w["text"]).strip() for w in run)


def suggest_from_words(words: list[dict], rect) -> dict:
    """{detail_no, title, words, confidence} for a rectangle drawn over a detail. The bubble number is a short token
    ``^\\d{1,2}[A-Z]?$`` followed on its baseline by an uppercase title; when several qualify the largest wins, then the
    lowest, then the leftmost (details are titled under their bottom-left corner). Scale notes are never title words.

    confidence (0..1), each rule adds:
      0.40 a bubble number with a title run beside it   (0.15 a lone number token, no title)
      0.25 the title has two or more words
      0.15 the number is printed at least 1.5x the title's height (a bubble number, not a dimension or note digit)
      0.10 the number sits in the lower half of the rectangle
      0.10 it is the only number in the rectangle with a title beside it
    With no number at all, the lowest uppercase line of 2+ words is offered as the title at 0.20."""
    x0, y0, x1, y1 = _rect(rect)
    inside = [w for w in words if x0 <= _cx(w) <= x1 and y0 <= _cy(w) <= y1]
    nums = [w for w in inside if DETAIL_RE.match(_tok(w)) and _tok(w) == str(w["text"]).strip().upper()]
    titled = [(w, _title_run(inside, w)) for w in nums]
    titled = [(w, run) for w, run in titled if run]
    in_runs = {id(o) for _w, run in titled for o in run}
    titled = [(w, run) for w, run in titled if id(w) not in in_runs]   # "2" in "ISLAND 2 - ELEVATION" is title text
    if titled:
        bubble, run = max(titled, key=lambda p: (_size(p[0]), _cy(p[0]), -p[0]["x0"]))
        conf = 0.40
        conf += 0.25 if len(run) >= 2 else 0.0
        title_h = statistics.median(_size(w) for w in run)
        conf += 0.15 if _size(bubble) >= 1.5 * title_h else 0.0
        conf += 0.10 if _cy(bubble) >= (y0 + y1) / 2 else 0.0
        conf += 0.10 if len(titled) == 1 else 0.0
        return {"detail_no": _tok(bubble), "title": _title_text(run), "words": [bubble, *run],
                "confidence": round(min(1.0, conf), 2)}
    if nums:
        bubble = max(nums, key=lambda w: (_size(w), _cy(w), -w["x0"]))
        return {"detail_no": _tok(bubble), "title": "", "words": [bubble], "confidence": 0.15}
    best: list[dict] = []
    for w in sorted(inside, key=lambda w: (-_cy(w), w["x0"])):
        if not _is_title_word(w) or any(_same_baseline(w, o) and o["x1"] <= w["x0"] and _is_title_word(o)
                                        and w["x0"] - o["x1"] <= 2.5 * max(_cw(o), _cw(w)) for o in inside):
            continue   # not the start of a line
        run = [w]
        for o in _row_right(inside, w, 2.5):
            if not _is_title_word(o):
                break
            run.append(o)
        if len(run) >= 2 and sum(any(c.isalpha() for c in str(o["text"])) for o in run) >= 2:
            best = run
            break
    if best:
        return {"detail_no": None, "title": _title_text(best), "words": best, "confidence": 0.20}
    return {"detail_no": None, "title": "", "words": [], "confidence": 0.0}


# ── find the detail marks printed on a sheet ─────────────────────────────────────────────────────────────────────────
def _excluded(words: list[dict]) -> set[int]:
    """Indexes of words that are never part of a detail mark: the title-block sheet number (a token at least 2.5x the
    sheet's median text height in the bottom-right corner) and words on a line that carries a date (revision and issue
    tables)."""
    if not words:
        return set()
    median = statistics.median(_size(w) for w in words)
    out = set()
    dated = [w for w in words if DATE_RE.match(_tok(w))]
    for i, w in enumerate(words):
        if _cx(w) > 0.75 and _cy(w) > 0.75 and _size(w) >= 2.5 * median:
            out.add(i)
        elif dated and any(d is not w and _same_baseline(d, w) and abs(_cx(d) - _cx(w)) < 0.25 for d in dated):
            out.add(i)
    return out


def _alone(words: list[dict], w: dict) -> bool:
    """No other word on w's baseline within two character widths: a mark's text stands by itself."""
    reach = 2.0 * _cw(w)
    for o in words:
        if o is w or not _same_baseline(o, w):
            continue
        gap = max(o["x0"] - w["x1"], w["x0"] - o["x1"])
        if gap < reach:
            return False
    return True


def find_detail_refs(words: list[dict]) -> list[dict]:
    """[{detail_no, sheet_no, label, rect}] for every detail mark on a sheet, each once. Three printed forms:

    * stacked: a detail token over a sheet token (or, as the Arlington elevation marks print them, the sheet token over
      the detail token), each alone on its line, sizes within 1.5x, horizontally overlapping with centres within half
      the wider token, the gap between them under two glyph heights;
    * one line, split into words: ``3`` ``/`` ``A853`` (or ``3/`` ``A853``, ``3`` ``/A853``), gaps under one character;
    * one word: ``3B/A853`` or ``A853/3B``.
    ``label`` is ``"<detail>/<sheet>"``; ``rect`` the union box of the words used, [[x0,y0],[x1,y1]]."""
    ws = [w for w in words if str(w.get("text", "")).strip()]
    skip = _excluded(ws)
    used: set[int] = set()
    refs: list[dict] = []
    index = {id(w): i for i, w in enumerate(ws)}

    def add(detail: str, sheet: str, parts: list[dict]) -> None:
        for p in parts:
            used.add(index[id(p)])
        refs.append({"detail_no": detail, "sheet_no": sheet, "label": f"{detail}/{sheet}", "rect": _union(parts)})

    # one line: the word itself, or it and up to two neighbours joined across hairline gaps
    for w in sorted(ws, key=lambda w: (round(_cy(w), 4), w["x0"])):
        k = index[id(w)]
        if k in used or k in skip:
            continue
        chain = [w]
        for o in _row_right(ws, w, 1.0)[:2]:
            chain.append(o)
        for n in range(len(chain), 0, -1):
            parts = chain[:n]
            if any(index[id(p)] in used or index[id(p)] in skip for p in parts):
                continue
            m = PAIR_RE.match("".join(_tok(p) for p in parts))
            if m:
                add(m.group("d1") or m.group("d2"), m.group("s1") or m.group("s2"), parts)
                break

    # stacked: detail over sheet, or sheet over detail
    pairs = []
    for i, a in enumerate(ws):
        if i in used or i in skip or not DETAIL_RE.match(_tok(a)) or not _alone(ws, a):
            continue
        for j, b in enumerate(ws):
            if j in used or j in skip or not SHEET_RE.match(_tok(b)) or not _alone(ws, b):
                continue
            big, small = max(_size(a), _size(b)), min(_size(a), _size(b))
            if big > 1.5 * small:
                continue
            upper, lower = (a, b) if _cy(a) < _cy(b) else (b, a)
            gap = lower["y0"] - upper["y1"]
            if gap < -0.25 * min(_h(a), _h(b)) or gap > 2.0 * max(_h(a), _h(b)):
                continue
            if min(a["x1"], b["x1"]) <= max(a["x0"], b["x0"]):
                continue
            if abs(_cx(a) - _cx(b)) > 0.5 * max(a["x1"] - a["x0"], b["x1"] - b["x0"]):
                continue
            pairs.append((gap + abs(_cx(a) - _cx(b)), i, j))
    for _d, i, j in sorted(pairs):
        if i in used or j in used:
            continue
        add(_tok(ws[i]), _tok(ws[j]), [ws[i], ws[j]])
    return refs
