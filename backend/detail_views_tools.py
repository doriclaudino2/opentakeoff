"""Assistant / MCP tools for Detail Views (detail_views.py; contract: docs/detail-views/CONTRACT.md).

A Detail View is a named rectangle over a drawing's detail (``detailview-A853-3B-kitchen-type-island-2-elevation-1-1``);
the detail marks printed on plans (``3B`` over ``A853``) are links to those views; every view's summary is computed
from the shapes inside it and from its child / linked views, never typed. These tools call the same routes the
canvas uses, so what the agent creates is what the estimator sees and edits. Open a view on the canvas with
``/projects/<project_id>/canvas?view=<view_id>``.
"""
from __future__ import annotations

_BASE = "/api/projects/{project_id}/detail-views"
_PT = {"type": "array", "minItems": 2, "maxItems": 2, "items": {"type": "number", "minimum": 0, "maximum": 1}}
_RECT = {"type": "array", "minItems": 2, "maxItems": 2, "items": _PT,
         "description": "[[x0,y0],[x1,y1]] normalized 0..1 of the sheet, origin top-left, y down (the verts_norm frame)"}
_SHEET = {"type": "string", "minLength": 1, "maxLength": 300, "description": "sheet key \"file.pdf#page\" (get_annotations)"}
_VIEW_ID = {"type": "string", "minLength": 1, "maxLength": 200, "description": "a detail view id (list_detail_views)"}
_KIND = {"type": "string", "enum": ["building", "floor", "unit", "room", "assembly", "detail"]}


def _obj(props: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "additionalProperties": False, "required": required or [], "properties": props}


TOOLS = [
    {
        "name": "list_detail_views",
        "description": ("Every Detail View of the project (named rectangles over drawing details, floors, units, rooms) and "
                        "every detail link (a detail mark printed on a plan, e.g. 3B over A853, pointing at a view) with "
                        "its status: resolved, unresolved (the sheet is in the set, no view drawn yet) or not_in_package. "
                        "Open one on the canvas with /projects/<project_id>/canvas?view=<id>."),
        "input_schema": _obj({}),
        "method": "GET", "path": "/api/projects/{project_id}/detail-views", "kind": "read",
    },
    {
        "name": "suggest_detail_view",
        "description": ("Read the drawing's own text inside a rectangle and propose the Detail View for it: the detail "
                        "number in its bubble, the title beside it (\"3B KITCHEN TYPE ISLAND 2 - ELEVATION 1\") and the id "
                        "detailview-<sheet>-<detail>-<title>-<n>. Text layer only; nothing is saved. Then create_detail_view."),
        "input_schema": _obj({"sheet_id": _SHEET, "rect": _RECT}, ["sheet_id", "rect"]),
        "method": "POST", "path": "/api/projects/{project_id}/detail-views/suggest", "body": ("sheet_id", "rect"), "kind": "read",
    },
    {
        "name": "create_detail_view",
        "description": ("Save a Detail View: a rectangle over a detail (or a floor, unit, room or assembly) on one sheet. "
                        "Without id the server builds detailview-<sheet>-<detail>-<title>-<n>. parent_id nests it (a child "
                        "on the same sheet must lie inside its parent). It moves no quantity: its summary is computed "
                        "from the shapes already inside it."),
        "input_schema": _obj({
            "sheet_id": _SHEET, "rect": _RECT,
            "title": {"type": "string", "maxLength": 200}, "detail_no": {"type": "string", "maxLength": 8},
            "kind": _KIND, "parent_id": _VIEW_ID, "id": _VIEW_ID,
        }, ["sheet_id", "rect"]),
        "method": "POST", "path": "/api/projects/{project_id}/detail-views",
        "body": ("sheet_id", "rect", "title", "detail_no", "kind", "parent_id", "id"), "kind": "write",
    },
    {
        "name": "link_detail",
        "description": ("Link one detail mark printed on a plan (its small rectangle, e.g. around 3B over A853) to the Detail "
                        "View of that detail. The link resolves when a view with that sheet and detail number exists; "
                        "otherwise it stays unresolved (or not_in_package when the sheet is not in this set) and is never "
                        "dropped."),
        "input_schema": _obj({
            "from_sheet_id": _SHEET, "from_rect": _RECT,
            "target_sheet_no": {"type": "string", "minLength": 1, "maxLength": 12, "description": "e.g. A853"},
            "target_detail_no": {"type": "string", "minLength": 1, "maxLength": 8, "description": "e.g. 3B"},
            "label": {"type": "string", "maxLength": 40, "description": "as printed, e.g. 3B/A853"},
        }, ["from_sheet_id", "from_rect", "target_sheet_no", "target_detail_no"]),
        "method": "POST", "path": "/api/projects/{project_id}/detail-views/links",
        "body": ("from_sheet_id", "from_rect", "target_sheet_no", "target_detail_no", "label"), "kind": "write",
    },
    {
        "name": "autolink_details",
        "description": ("Find every detail mark printed on the sheets (a detail number stacked over a sheet number, e.g. 3B "
                        "over A853) from the PDF text layer and link it to its Detail View. Idempotent: running it again "
                        "updates the same links. Report created/updated and the unresolved ones (views still to draw)."),
        "input_schema": _obj({"sheet_ids": {"type": "array", "maxItems": 400, "items": _SHEET,
                                            "description": "sheets to scan (default: every sheet)"}}),
        "method": "POST", "path": "/api/projects/{project_id}/detail-views/autolink", "body": ("sheet_ids",), "kind": "write",
    },
    {
        "name": "build_detail_map",
        "description": ("Map the whole set in the background: every titled detail printed on the sheets (bubble number + "
                        "title over its scale, read from the PDF text layer and trimmed to its drawn ink) becomes a Detail "
                        "View, then every detail mark is linked to it. Views a person drew or edited are kept. Returns at "
                        "once with the state; poll detail_map_status until state is done, then report views and links "
                        "(resolved / unresolved / not in this package). force:true re-reads auto views a person edited."),
        "input_schema": _obj({"force": {"type": "boolean", "description": "re-read the auto views a person edited"}}),
        "method": "POST", "path": "/api/projects/{project_id}/detail-views/build", "body": ("force",), "kind": "write",
    },
    {
        "name": "detail_map_status",
        "description": ("The state of the automatic detail map: running (sheets read so far of the total) or the last "
                        "pass's counts (views created/kept, links resolved/unresolved/not in this package, seconds)."),
        "input_schema": _obj({}),
        "method": "GET", "path": "/api/projects/{project_id}/detail-views/build", "kind": "read",
    },
    {
        "name": "get_detail_view_summary",
        "description": ("The summary of one Detail View, computed from what is inside it: TOTAL by category and type with "
                        "the physical ids (each counted once), its own shapes, the SUB-ITEMS (child views and the views its "
                        "detail marks link to, each with its own summary), what is declared not marked, and its unresolved "
                        "links. Condition multipliers are reported, never applied. Recite it; do not recount by hand."),
        "input_schema": _obj({"view_id": _VIEW_ID}, ["view_id"]),
        "method": "GET", "path": "/api/projects/{project_id}/detail-views/{view_id}/summary", "path_args": ("view_id",), "kind": "read",
        "result_limit": 24000,
    },
    {
        "name": "resolve_detail",
        "description": ("The Detail View for a detail mark: sheet number + detail number (A853, 3B) → the view, or not "
                        "found. Open it with /projects/<project_id>/canvas?view=<id>."),
        "input_schema": _obj({"sheet_no": {"type": "string", "minLength": 1, "maxLength": 12},
                              "detail_no": {"type": "string", "minLength": 1, "maxLength": 8}}, ["sheet_no", "detail_no"]),
        "method": "GET", "path": "/api/projects/{project_id}/detail-views/resolve", "query": {"sheet_no": "sheet_no", "detail_no": "detail_no"},
        "kind": "read",
    },
]
