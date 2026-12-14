"""fork_titles: a sheet's title read from its own title block (the layout of The Gallery Arlington DD set)."""
import json

import fork_titles as ft


def W(text, x0, y0, size, w=None):
    """A word box: normalized x/y, `size` = height in points (a 2448 x 1584 pt sheet ~ 1 pt = 1/1584 of the height)."""
    h = size / 1584
    return {"text": text, "x0": x0, "y0": y0, "x1": x0 + (w or 0.006 * len(text)), "y1": y0 + h, "size": size}


def block(title_lines, number="A831"):
    """The right-hand title block column: stage label, a big gap, the title lines, the small scale row, the number."""
    ws = [W("DESIGN", 0.95, 0.818, 21), W("DEVELOPMENT", 0.95, 0.829, 21)]
    y = 0.906
    for line in title_lines:
        x = 0.92
        for word in line.split():
            ws.append(W(word, x, y, 21)); x += 0.006 * len(word) + 0.004
        y += 0.0107
    ws += [W("SCALE", 0.92, 0.949, 10.5), W("PROJECT", 0.95, 0.949, 10.5), W("#", 0.97, 0.949, 10.5),
           W("DATE", 0.98, 0.949, 10.5), W("ISSUED", 0.99, 0.949, 10.5),
           W('1/4"', 0.92, 0.954, 10.5), W("=", 0.93, 0.954, 10.5), W("1'-0\"", 0.935, 0.954, 10.5),
           W("259033", 0.95, 0.954, 10.5), W("11/19/2026", 0.98, 0.954, 10.5),
           W(number, 0.948, 0.965, 50.4)]
    # the rest of the sheet: plenty of small notes so the number stands out by size
    ws += [W(f"NOTE{i}", 0.1 + (i % 10) * 0.05, 0.1 + (i // 10) * 0.05, 9) for i in range(60)]
    return ws


def test_two_line_title_with_a_trailing_dash():
    assert ft.title_from_words(block(["ENLARGED UNIT PLAN -", "2 BR V"])) == "ENLARGED UNIT PLAN - 2 BR V"


def test_three_line_title():
    assert ft.title_from_words(block(["UNIT KITCHEN -", "ISLAND/PENINSULA", "GALLEY"], "A853")) == \
        "UNIT KITCHEN - ISLAND/PENINSULA GALLEY"


def test_short_sheet_number():
    assert ft.title_from_words(block(["DOOR SCHEDULE AND", "ELEVATIONS"], "A05")) == "DOOR SCHEDULE AND ELEVATIONS"


def test_the_stage_label_above_a_gap_is_not_the_title():
    t = ft.title_from_words(block(["LEVEL 1 FLOOR PLAN -", "NORTH"], "A110"))
    assert t == "LEVEL 1 FLOOR PLAN - NORTH" and "DEVELOPMENT" not in t


def test_a_north_arrow_letter_left_of_the_title_is_dropped():
    words = block(["ARCHITECTURAL SITE", "PLAN"], "A000")
    plan = next(w for w in words if w["text"] == "PLAN")
    words.append(W("N", 0.877, plan["y0"], 24, w=0.007))   # the arrow's N, left of the title column
    assert ft.title_from_words(words) == "ARCHITECTURAL SITE PLAN"


def test_no_title_block_no_title():
    notes = [W(f"NOTE{i}", 0.1 + (i % 10) * 0.05, 0.1 + (i // 10) * 0.05, 9) for i in range(60)]
    assert ft.title_from_words(notes) is None


def test_a_sheet_number_no_bigger_than_the_notes_is_not_trusted():
    words = block(["ENLARGED UNIT PLAN"], "A831")
    for w in words:
        if w["text"] == "A831":
            w["size"] = 9
    assert ft.title_from_words(words) is None


def test_cache_round_trip_and_version(tmp_path, monkeypatch):
    import durable
    monkeypatch.setattr(durable, "replace", lambda src, dst: __import__("os").replace(src, dst))
    ft._write(tmp_path, "abc", {1: "COVER", 101: "UNIT KITCHEN - ISLAND/PENINSULA GALLEY"})
    assert ft.cached(tmp_path, "abc") == {1: "COVER", 101: "UNIT KITCHEN - ISLAND/PENINSULA GALLEY"}
    assert ft.cached(tmp_path, "other") is None
    p = tmp_path / "os_read" / "fork-titles-abc.json"
    doc = json.loads(p.read_text(encoding="utf-8")); doc["v"] = 0; p.write_text(json.dumps(doc), encoding="utf-8")
    assert ft.cached(tmp_path, "abc") is None


def test_warm_is_off_where_background_reads_are_off(tmp_path, monkeypatch):
    monkeypatch.setenv("OTP_OS_READ_BACKGROUND", "0")
    assert ft.warm("p", tmp_path, [{"name": "x.pdf", "sha256": "abc"}]) is False
