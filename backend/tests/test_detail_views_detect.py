"""Detail Views detection (docs/detail-views/CONTRACT.md, "Detection module").

The word lists are hand-built. Their layouts follow what the native text layer of a real architectural set prints
(an enlarged-plan sheet and a kitchen-elevation sheet): the bubble number is about twice the title's height and
top-aligned with it, the title's dash is its own word, the scale note sits just under the title, a one-line
detail mark reads as three words (``3`` ``/`` ``A853``) and an elevation mark stacks the sheet number OVER the
detail number."""
import json

import pytest

import detail_views_detect as dvd
import store


def w(text, x0, y0, x1, y1, size=None):
    return {"text": text, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "size": size if size is not None else round((y1 - y0) * 2160, 2)}


# a detail title row as printed under detail 3B: bubble 19 pt, title 9.6 pt, scale note 6.6 pt below
DETAIL_3B = [
    w("DISHWASHER", 0.5749, 0.4728, 0.5923, 0.4773),     # a label in the drawing above the title
    w("3B", 0.5578, 0.4853, 0.5655, 0.4941),
    w("KITCHEN", 0.5694, 0.4849, 0.5832, 0.4894),
    w("TYPE", 0.5840, 0.4849, 0.5923, 0.4894),
    w("ISLAND", 0.5931, 0.4849, 0.6045, 0.4894),
    w("2", 0.6053, 0.4849, 0.6071, 0.4894),
    w("-", 0.6079, 0.4849, 0.6090, 0.4894),
    w("ELEVATION", 0.6098, 0.4849, 0.6275, 0.4894),
    w("1", 0.6284, 0.4849, 0.6302, 0.4894),
    w('1/2"', 0.5698, 0.4916, 0.5735, 0.4947),
    w("=", 0.5741, 0.4916, 0.5754, 0.4947),
    w("1'-0\"", 0.5760, 0.4916, 0.5803, 0.4947),
]


def test_suggest_reads_bubble_and_title():
    got = dvd.suggest_from_words(DETAIL_3B, [[0.55, 0.25], [0.70, 0.50]])
    assert got["detail_no"] == "3B"
    assert got["title"] == "KITCHEN TYPE ISLAND 2 - ELEVATION 1"
    assert [x["text"] for x in got["words"]][0] == "3B"
    assert got["confidence"] == 1.0


def test_suggest_ignores_scale_line_even_when_it_starts_first():
    words = [dict(x) for x in DETAIL_3B]
    # move the scale note left so it starts before the title's first word on the bubble's baseline
    for x in words:
        if x["text"] in ('1/2"', "=", "1'-0\""):
            x["x0"] -= 0.0010
            x["x1"] -= 0.0010
    got = dvd.suggest_from_words(words, [0.55, 0.25, 0.70, 0.50])   # flat rect form accepted too
    assert got["title"] == "KITCHEN TYPE ISLAND 2 - ELEVATION 1"
    assert not any('"' in x["text"] or x["text"] == "=" for x in got["words"])


def test_suggest_picks_largest_bubble_among_several_numbers():
    words = DETAIL_3B + [
        w("4", 0.6000, 0.3000, 0.6018, 0.3045),            # a note digit in the drawing, title-height
        w("WALL", 0.6026, 0.3000, 0.6100, 0.3045),
    ]
    got = dvd.suggest_from_words(words, [[0.55, 0.25], [0.70, 0.50]])
    assert got["detail_no"] == "3B"
    assert got["confidence"] < 1.0          # another number with words beside it: not the only candidate


def test_suggest_without_number_offers_title_at_low_confidence():
    words = [x for x in DETAIL_3B if x["text"] != "3B"]
    words = [x for x in words if x["text"] not in ("2", "1")]
    got = dvd.suggest_from_words(words, [[0.55, 0.25], [0.70, 0.50]])
    assert got["detail_no"] is None
    assert got["title"].startswith("KITCHEN TYPE ISLAND")
    assert got["confidence"] == 0.2


def test_suggest_empty_rect():
    got = dvd.suggest_from_words(DETAIL_3B, [[0.0, 0.0], [0.1, 0.1]])
    assert got == {"detail_no": None, "title": "", "words": [], "confidence": 0.0}


def _labels(refs):
    return sorted(r["label"] for r in refs)


def test_stacked_detail_over_sheet():
    words = [w("3B", 0.4800, 0.5000, 0.4839, 0.5045), w("A853", 0.4784, 0.5096, 0.4858, 0.5141)]
    refs = dvd.find_detail_refs(words)
    assert refs == [{"detail_no": "3B", "sheet_no": "A853", "label": "3B/A853",
                     "rect": [[0.4784, 0.5], [0.4858, 0.5141]]}]


def test_stacked_sheet_over_detail_as_elevation_marks_print_it():
    words = [w("A853", 0.7528, 0.3657, 0.7602, 0.3702), w("3B", 0.7544, 0.3753, 0.7583, 0.3798),
             w("A853", 0.7994, 0.5993, 0.8067, 0.6038), w("2B", 0.8013, 0.6091, 0.8051, 0.6135)]
    assert _labels(dvd.find_detail_refs(words)) == ["2B/A853", "3B/A853"]


def test_stacked_too_far_apart_or_offset_is_not_a_mark():
    words = [w("3B", 0.4800, 0.5000, 0.4839, 0.5045), w("A853", 0.4784, 0.5300, 0.4858, 0.5345),   # 6 heights down
             w("4", 0.3000, 0.5000, 0.3018, 0.5045), w("A854", 0.3100, 0.5096, 0.3174, 0.5141)]    # beside, not under
    assert dvd.find_detail_refs(words) == []


def test_one_line_mark_split_into_words():
    words = [w("3", 0.7054, 0.6908, 0.7077, 0.6966), w("/", 0.7090, 0.6908, 0.7102, 0.6966),
             w("A853", 0.7115, 0.6908, 0.7212, 0.6966),
             w("2", 0.7576, 0.6437, 0.7599, 0.6495), w("/", 0.7612, 0.6437, 0.7624, 0.6495),
             w("A867", 0.7637, 0.6437, 0.7734, 0.6495)]
    refs = dvd.find_detail_refs(words)
    assert _labels(refs) == ["2/A867", "3/A853"]
    three = next(r for r in refs if r["label"] == "3/A853")
    assert three["rect"] == [[0.7054, 0.6908], [0.7212, 0.6966]]


def test_single_token_forms():
    words = [w("3B/A853", 0.2, 0.2, 0.23, 0.205), w("A853/4B", 0.4, 0.4, 0.43, 0.405)]
    refs = dvd.find_detail_refs(words)
    assert _labels(refs) == ["3B/A853", "4B/A853"]
    assert next(r for r in refs if r["detail_no"] == "4B")["sheet_no"] == "A853"


def test_title_block_number_and_dates_are_not_marks():
    body = [w(f"NOTE{i}", 0.1 + 0.01 * i, 0.1, 0.108 + 0.01 * i, 0.1045) for i in range(10)]
    words = body + [
        # title block: sheet title digit over the huge sheet number in the bottom-right corner
        w("2", 0.9640, 0.9450, 0.9680, 0.9547, 21.0),
        w("A831", 0.9476, 0.9649, 0.9875, 0.9883, 50.4),
        # revision table row: number, date, sheet
        w("1", 0.8000, 0.9000, 0.8018, 0.9045), w("11/19/2026", 0.8100, 0.9000, 0.8300, 0.9045),
        w("A831", 0.7990, 0.9090, 0.8064, 0.9135), w("11/20/2026", 0.8100, 0.9090, 0.8300, 0.9135),
        # a scale note is never a mark
        w('1/2"', 0.5, 0.5, 0.5037, 0.5031), w("=", 0.5041, 0.5, 0.5054, 0.5031), w("1'-0\"", 0.506, 0.5, 0.5103, 0.5031),
    ]
    assert dvd.find_detail_refs(words) == []


def test_each_mark_once():
    words = [w("3", 0.7054, 0.6908, 0.7077, 0.6966), w("/", 0.7090, 0.6908, 0.7102, 0.6966),
             w("A853", 0.7115, 0.6908, 0.7212, 0.6966),
             w("4", 0.7070, 0.7000, 0.7093, 0.7058)]   # a digit right under the sheet token must not re-pair it
    assert _labels(dvd.find_detail_refs(words)) == ["3/A853"]


# ── the text reader on a real (generated) PDF ────────────────────────────────────────────────────────────────────────
def test_sheet_words_reads_text_layer_normalized(tmp_path, monkeypatch):
    fitz = pytest.importorskip("pdf_fixtures")
    try:
        import pdfdoc   # noqa: F401 - the reader needs PDFium
    except Exception as exc:   # noqa: BLE001
        pytest.skip(f"pdf reader unavailable: {exc}")
    monkeypatch.setattr(store, "PROJECTS_DIR", tmp_path)
    src = tmp_path / "p1" / "source"
    src.mkdir(parents=True)
    (tmp_path / "p1" / "project.json").write_text(json.dumps({"id": "p1", "name": "Detail test"}))
    doc = fitz.Document()
    doc.new_page(width=400, height=200).insert_text((10, 20), "COVER", fontsize=10)
    p2 = doc.new_page(width=400, height=200)
    p2.insert_text((100, 100), "3B", fontsize=20)
    p2.insert_text((130, 100), "KITCHEN ELEVATION", fontsize=10)
    p3 = doc.new_page(width=400, height=200)
    p3.insert_text((100, 100), "ROT", fontsize=10)
    p3.set_rotation(90)          # shown 200 wide, 400 tall: words come back in the shown frame, like the canvas
    doc.save(src / "plan.pdf")

    words = dvd.sheet_words("p1", "plan.pdf#2")
    texts = [x["text"] for x in words]
    assert sorted(texts) == ["3B", "ELEVATION", "KITCHEN"]
    bubble = next(x for x in words if x["text"] == "3B")
    assert set(bubble) == {"text", "x0", "y0", "x1", "y1", "size"}
    assert 0.24 < bubble["x0"] < 0.26                  # 100 pt of 400
    assert 0.35 < bubble["y0"] < bubble["y1"] <= 0.56  # baseline at 100 pt of 200 (+ descender), top-left origin, y down
    assert bubble["size"] > next(x for x in words if x["text"] == "KITCHEN")["size"]
    assert dvd.sheet_words("p1", "plan.pdf#2") == words          # cached read gives the same answer
    assert [x["text"] for x in dvd.sheet_words("p1", "plan.pdf")] == ["COVER"]   # page 1 has no "#1"
    got = dvd.suggest_from_words(words, [[0, 0], [1, 1]])
    assert got["detail_no"] == "3B" and got["title"] == "KITCHEN ELEVATION"
    rot = dvd.sheet_words("p1", "plan.pdf#3")[0]
    assert rot["text"] == "ROT"
    assert (rot["y1"] - rot["y0"]) * 400 > (rot["x1"] - rot["x0"]) * 200   # in points: turned text runs down the page
    assert 0.24 < rot["y0"] < 0.27 and 0.4 < rot["x0"] < rot["x1"] < 0.6
    with pytest.raises(FileNotFoundError):
        dvd.sheet_words("p1", "missing.pdf#2")
