"""Fork: sheet TITLES from each page's own title block, for sets read without the Plan Indexer.

Upstream, a set read by the free readers lists each sheet by its title-block NUMBER (os_reading) and by its FILE name and
page (``"<file> p.17"``): titles were left to the paid Plan Indexer (plan_index.summary, "Titles stay the Plan
Indexer's"). This module reads the title from the text the drawing prints in its title block, deterministically, from the
PDF text layer only (free_reading: no OCR, no model, no network), so the sheet list, the canvas tabs and the agent's
get_plan_index say "A853 — UNIT KITCHEN - ISLAND/PENINSULA GALLEY".

The rule (true of CAD title blocks, checked on The Gallery Arlington DD set): the sheet number is the largest
sheet-number-shaped word in the bottom-right of the page; the title is the run of lines just ABOVE it in the same column,
in one font size, broken off at the first big vertical gap (the stage label "DESIGN DEVELOPMENT", the firm block) and
ending above the small "SCALE / PROJECT # / DATE ISSUED" row. Unknown → no title (the file-and-page name stays): a title
is never guessed.

Results are cached per file (``<project>/os_read/fork-titles-<sha256>.json``) and filled in the background, one open of
the PDF per file: plan_index.summary is polled and never reads a page itself.
"""
from __future__ import annotations

import json
import logging
import os
import re
import statistics
import threading
from pathlib import Path

log = logging.getLogger(__name__)

TITLES_V = 1
SHEET_RE = re.compile(r"^[A-Z]{1,3}-?\d{1,4}(\.\d{1,2})?[A-Z]?$")
SMALL_ROW = re.compile(r"^(SCALE|PROJECT|DATE|DRAWN|CHECKED|ISSUED|SHEET|NO\.?|#)$", re.I)
_WARMING: set[str] = set()
_GUARD = threading.Lock()


def _lines(words: list[dict], tol: float = 0.5) -> list[dict]:
    """Words → lines: same baseline band (boxes overlapping by `tol` of the smaller height), left to right."""
    out: list[dict] = []
    for w in sorted(words, key=lambda w: (w["y0"], w["x0"])):
        h = max(w["y1"] - w["y0"], 1e-6)
        for ln in out:
            lh = max(ln["y1"] - ln["y0"], 1e-6)
            ov = min(ln["y1"], w["y1"]) - max(ln["y0"], w["y0"])
            if ov >= tol * min(h, lh):
                ln["words"].append(w)
                ln["y0"], ln["y1"] = min(ln["y0"], w["y0"]), max(ln["y1"], w["y1"])
                ln["x0"], ln["x1"] = min(ln["x0"], w["x0"]), max(ln["x1"], w["x1"])
                break
        else:
            out.append({"words": [w], "y0": w["y0"], "y1": w["y1"], "x0": w["x0"], "x1": w["x1"]})
    for ln in out:
        ln["words"].sort(key=lambda w: w["x0"])
        ln["text"] = " ".join(w["text"] for w in ln["words"]).strip()
        ln["size"] = statistics.median(w.get("size") or 0 for w in ln["words"])
    return sorted(out, key=lambda ln: ln["y0"])


def sheet_number_word(words: list[dict]) -> dict | None:
    """The title block's sheet number: the largest sheet-number-shaped word in the bottom-right quarter."""
    cands = [w for w in words if SHEET_RE.match(w["text"]) and w["x0"] >= 0.6 and w["y0"] >= 0.6]
    if not cands:
        return None
    best = max(cands, key=lambda w: (w.get("size") or 0, w["y0"]))
    sizes = sorted(w.get("size") or 0 for w in words)
    median = sizes[len(sizes) // 2] if sizes else 0
    return best if (best.get("size") or 0) >= 2 * max(median, 1e-6) else None


def title_from_words(words: list[dict], sheet_no_word: dict | None = None) -> str | None:
    """The sheet title printed above the sheet number in the title block (pure: word dicts with normalized boxes and
    `size`), or None. See the module docstring for the rule."""
    no = sheet_no_word or sheet_number_word(words)
    if not no:
        return None
    col_x0 = no["x0"] - 0.08
    above = [w for w in words if w["x0"] >= col_x0 and w["y1"] <= no["y0"] + 1e-6 and w["y0"] >= no["y0"] - 0.2
             and w is not no]
    lines = [ln for ln in _lines(above) if ln["text"]]
    if not lines:
        return None
    # drop the small labels/values row(s) right above the number (SCALE / PROJECT # / DATE ISSUED and their values)
    while lines and (any(SMALL_ROW.match(w["text"]) for w in lines[-1]["words"]) or lines[-1]["size"] < 0.6 * max(ln["size"] for ln in lines)):
        lines.pop()
    if not lines:
        return None
    # the title: the bottom-most run of lines in one font size, broken at the first vertical gap bigger than 1.6 lines
    run = [lines[-1]]
    for ln in reversed(lines[:-1]):
        prev = run[-1]
        h = max(prev["y1"] - prev["y0"], 1e-6)
        if abs(ln["size"] - prev["size"]) > 0.15 * prev["size"] or prev["y0"] - ln["y1"] > 1.6 * h:
            break
        run.append(ln)
    # a north arrow's "N" (or a stray mark) sits LEFT of the title's own column: one- or two-letter words that end before
    # the left edge of the title's real words are not part of it (Arlington A000/A100: "ARCHITECTURAL SITE N PLAN")
    real = [w for ln in run for w in ln["words"] if len(w["text"]) >= 3]
    left = min((w["x0"] for w in real), default=0.0)
    keep = lambda w: not (len(w["text"]) <= 2 and w["x1"] < left - 0.004)
    text = " ".join(" ".join(w["text"] for w in ln["words"] if keep(w)) for ln in reversed(run))
    text = re.sub(r"\s+", " ", text).strip(" -–—:")
    if len(text) < 3 or not re.search(r"[A-Za-z]{2}", text) or SHEET_RE.match(text):
        return None
    return text[:160]


# ── cache + background read ───────────────────────────────────────────────────────────────────────────────────────────
def _cache_path(project_dir: Path, sha256: str) -> Path:
    return Path(project_dir) / "os_read" / f"fork-titles-{sha256}.json"


def cached(project_dir: Path, sha256: str) -> dict[int, str] | None:
    """{page (1-based): title} if this file's titles were read, else None. Never reads a page."""
    try:
        doc = json.loads(_cache_path(project_dir, sha256).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if doc.get("v") != TITLES_V or doc.get("sha256") != sha256:
        return None
    return {int(k): v for k, v in (doc.get("titles") or {}).items() if isinstance(v, str) and v}


def read_file(path: Path) -> dict[int, str]:
    """Every page's title for one PDF, one open of the file (free_reading's words: text layer, rotation applied)."""
    import free_reading
    out: dict[int, str] = {}
    with free_reading._open(path) as doc:
        for i in range(doc.page_count):
            raw, W, H = free_reading._visual_words(doc[i])
            if not (W > 0 and H > 0):
                continue
            words = [{"text": str(w[4]).strip(), "x0": w[0] / W, "y0": w[1] / H, "x1": w[2] / W, "y1": w[3] / H,
                      "size": w[3] - w[1]} for w in raw if str(w[4]).strip()]
            t = title_from_words(words)
            if t:
                out[i + 1] = t
    return out


def _write(project_dir: Path, sha256: str, titles: dict[int, str]) -> None:
    import durable
    path = _cache_path(project_dir, sha256)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"v": TITLES_V, "sha256": sha256, "titles": {str(k): v for k, v in titles.items()}},
                              ensure_ascii=False), encoding="utf-8")
    durable.replace(tmp, path)


def warm(project_id: str, project_dir: Path, files: list[dict]) -> bool:
    """Read the titles of the files that have none cached, in the background. True while a read runs."""
    # off on request, and wherever the free readers' background reads are off (the test suite sets that)
    if os.environ.get("OTP_FORK_TITLES", "1") == "0" or os.environ.get("OTP_OS_READ_BACKGROUND", "1") == "0":
        return False
    todo = [f for f in files if f.get("sha256") and cached(project_dir, f["sha256"]) is None]
    if not todo:
        return False
    with _GUARD:
        if project_id in _WARMING:
            return True
        _WARMING.add(project_id)

    def work():
        try:
            for f in todo:
                path = Path(project_dir) / "source" / f["name"]
                if path.exists():
                    _write(project_dir, f["sha256"], read_file(path))
        except Exception:   # noqa: BLE001 - the sheet list keeps its file-and-page names
            log.warning("fork titles: not read for %s", project_id, exc_info=True)
        finally:
            with _GUARD:
                _WARMING.discard(project_id)
    threading.Thread(target=work, name=f"fork-titles-{project_id}", daemon=True).start()
    return True
