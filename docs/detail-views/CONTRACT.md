# Detail Views — contract (frozen for the first slice)

Spatial navigation layer for the takeoff canvas: rectangles drawn over a drawing's details become
**Detail Views** with a readable id; the detail marks printed on plans (`3B` stacked over `A853`) become
**links** to those views; every view shows a **summary computed from what is inside it** (never typed).

Term: we say **detail** for both the mark printed on a drawing (`3B/A853`) and the view of that detail.
We never call it "callout" (in this app a callout is an arrow note).

## Storage

One file per project, next to the canvas: `workspace/projects/<pid>/takeoff_canvas/detail_views.json`.
Never written into `annotations.json` (a canvas autosave cannot drop it). Writes under
`project_lock.project_write_lock(pid)`, atomic replace via `durable` like `overlap_api._save_review`.

```json
{
  "schema": "opentakeoff.detail_views.v1",
  "views": [
    {
      "id": "detailview-A853-3-kitchen-type-island-2-plan-1",
      "sheet_id": "file.pdf#53",
      "sheet_no": "A853",
      "rect": [[0.40, 0.30], [0.75, 0.88]],
      "title": "KITCHEN TYPE ISLAND 2 - PLAN",
      "detail_no": "3",
      "kind": "detail",
      "parent_id": null,
      "not_marked": [],
      "created_by": "ui",
      "created_at": "2026-12-14T15:00:00+00:00",
      "updated_at": "2026-12-14T15:00:00+00:00"
    }
  ],
  "links": [
    {
      "id": "lnk-<12 hex>",
      "from_sheet_id": "file.pdf#53",
      "from_rect": [[0.48, 0.52], [0.52, 0.58]],
      "label": "3B/A853",
      "target_sheet_no": "A853",
      "target_detail_no": "3B",
      "target_view_id": "detailview-A853-3B-kitchen-type-island-2-elevation-1-1",
      "status": "resolved",
      "source": "autolink"
    }
  ],
  "audit": [{"ts": "...", "actor": "ui|agent", "op": "create_view|update_view|delete_view|link|autolink", "id": "..."}]
}
```

- `rect`: normalized `[[x0,y0],[x1,y1]]`, 0..1 of the sheet, origin top-left, y down — the same frame as
  canvas `verts_norm` and the `annotate` tool. Stored with x0<x1, y0<y1.
- `kind`: `building | floor | unit | room | assembly | detail`.
- `link.status`: `resolved` (target view exists) · `unresolved` (target sheet is in the project, no view yet)
  · `not_in_package` (target sheet number is not in this project). A link is never deleted for being unresolved.

## Id rule

`detailview-<sheet_no>-<detail_no>-<slug(title)>-<n>` — `n` is 1,2,… unique per (sheet_no, detail_no, slug).
`slug`: lowercase, `[a-z0-9]+` runs joined by `-`, max 60 chars. Missing detail_no → empty segment
(`detailview-A101--great-room-1`, as in the Company Brain viewer). Missing sheet_no → `p<page>` from sheet_id.
Regex (accepts the above): `^detailview-([A-Z]{1,3}\d{1,4}[A-Z]?|p\d+)-([0-9]{0,2}[A-Za-z]?)-([a-z0-9][a-z0-9-]*?)-(\d+)$`.

## Summary (computed)

`GET .../detail-views/{vid}/summary` →
```json
{
  "view": {...},
  "total": {"count": 9, "groups": [{"category": "Kitchen", "count": 9,
             "types": [{"label": "Base cabinet", "condition_id": "cnd-..", "count": 5, "multiplier": 1,
                        "ids": ["U108-K-B1", "..."]}]}]},
  "own": {...same shape, only shapes directly inside this view...},
  "sub_items": [{"view_id": "...", "title": "...", "sheet_no": "A853", "detail_no": "3B", "via": "child|link",
                 "summary": {...same shape as total, recursive...}}],
  "not_marked": [],
  "unresolved_links": [{"label": "3B/A855", "status": "not_in_package"}]
}
```
- A shape belongs to a view when it is on the same `sheet_id` and the centroid of its `verts_norm` is inside `rect`.
- Physical id of a shape = `shape.label` if non-empty, else `shape.id`. Counted **once** per type in any total.
- Sub-items = child views (`parent_id == vid`, or same sheet and rect fully inside) + target views of links whose
  `from_rect` centre is inside the view. Recursive, cycle-safe (a view is never expanded twice in one path), depth ≤ 6.
- `total` = unique union of the view's own shapes and every sub-item's total. Sub-items are listed, not added twice.
- Type label = the shape's condition `finish_tag`; category from the condition `trade` mapped to a display name,
  else keyword rules ported from the Company Brain viewer `_tree_category` (accessories, kitchen, vanity, doors,
  windows, closets and shelves, other).
- `multiplier` is reported from the condition; counts are never multiplied in the summary.

## HTTP (router prefix `/api/projects/{project_id}/detail-views`, `Depends(require_auth)`, access like overlap_api)

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `` | — | `{views, links}` |
| POST | `` | `{sheet_id, rect, title?, detail_no?, kind?, parent_id?, id?}` | created view (id built by the rule when absent; sheet_no from the plan index) |
| PATCH | `/{vid}` | any of `rect,title,detail_no,kind,parent_id,not_marked` | updated view (id never changes) |
| DELETE | `/{vid}` | — | `{deleted: vid}`; links pointing to it become `unresolved` |
| GET | `/{vid}/summary` | — | summary above |
| POST | `/suggest` | `{sheet_id, rect}` | `{sheet_no, detail_no, title, suggested_id, words: [...], confidence}` |
| POST | `/links` | `{from_sheet_id, from_rect, target_sheet_no, target_detail_no, label?}` | link |
| POST | `/autolink` | `{sheet_ids?: [...]}` (default: every sheet) | `{created, updated, links: [...], scanned_sheets}` idempotent |
| POST | `/build` | `{force?: bool}` | the map's state; maps the set in the background (see "Detail map") |
| GET | `/build` | — | `{state: never|running|linking|done|failed, sheets_done, sheets_total, views_created, views_kept, views_auto, links_resolved, links_unresolved, links_not_in_package, seconds, fingerprint}` |
| GET | `/resolve` | query `sheet_no, detail_no` | `{view}` or 404 |

## Detection module (`backend/detail_views_detect.py`, pure functions + one text reader)

```python
def sheet_words(project_id: str, sheet_id: str) -> list[dict]:
    """Native PDF words with normalized boxes: {text, x0, y0, x1, y1, size} (0..1, top-left origin)."""
def sheet_number(project_id: str, sheet_id: str) -> str | None
def project_sheet_numbers(project_id: str) -> dict[str, str]          # sheet_no -> sheet_id
def suggest_from_words(words: list[dict], rect) -> dict              # {detail_no, title, words, confidence}
def find_detail_refs(words: list[dict]) -> list[dict]                # [{detail_no, sheet_no, label, rect}]
```
`suggest_from_words` / `find_detail_refs` are pure (unit-tested on word lists); `sheet_words` reads the PDF text
layer only (no OCR, no paid reader). Detail title pattern: a short token `^\d{1,2}[A-Z]?$` (the bubble number)
followed on the same baseline by the longest uppercase title run; the stacked ref pattern: `^\d{1,2}[A-Z]?$`
vertically above `^[A-Z]{1,3}\d{2,4}[A-Z]?$` within ~2 glyph heights, horizontally overlapping.

## Agent tools (in `agent_tools.py`, same dict format as `annotate`)

`list_detail_views`, `create_detail_view`, `suggest_detail_view`, `link_detail`, `autolink_details`, `build_detail_map`, `detail_map_status`,
`get_detail_view_summary`, `navigate_to` (returns `/projects/{pid}/canvas?sheet=&view=`).

## Detail map (`backend/detail_views_auto.py`, added after the first slice)

Every titled detail printed in the set becomes a view, then every printed mark is linked (the autolink pass).

- Titles: the upstream reader `project_record.details` (`phrases` → `views` → `view_columns`): bubble number + title
  over its scale. A bubble the id rule cannot carry (`H-3`) is kept in the title with `detail_no: ""`.
- Rectangle: the view's cell on the sheet's grid (its column; from the cell above down to under its own title and
  scale; never past the title block at x = 0.88), trimmed to the vector paths and words inside it.
- Auto views carry `source: "auto"` and `edited: false`. A PATCH of `rect/title/detail_no/kind` on an auto view sets
  `edited: true`. A view without `source: "auto"` (drawn by a person) for the same sheet + detail is kept and no auto
  view is added; an edited auto view is kept unless `force`. An unedited auto view no longer printed is removed.
- Runs in a background thread, writes in batches of 10 sheets; `GET /detail-views` starts it when the source PDFs
  changed since the last pass (`auto_map.fingerprint`). Off with `OTP_FORK_DETAIL_MAP=0` or `OTP_OS_READ_BACKGROUND=0`.
- The record keeps the last pass in `auto_map`.

Stacked items ("pack"): four shelves one over the other are one count mark of a pack condition (`multiplier: 4`), not
four marks on one spot (overlap_guard reports every pair of marks of one condition within 1 ft as a double count). The
summary lists the mark once and reports `×4 on the estimate`; the count is never multiplied.

## Canvas route

`/projects/:id/canvas?sheet=<sheet_id>&view=<vid>&z=<zoom>&x=<pan>&y=<pan>` — opening it shows that sheet,
fits the view if `view` is set, else restores z/x/y. Back/Forward history across sheet+zoom; last place per
project in localStorage (`otp.canvas.last.<pid>`).
