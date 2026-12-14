# doriclaudino2/opentakeoff — what this fork adds

`main` follows [Kentucky-ai/opentakeoff](https://github.com/Kentucky-ai/opentakeoff) (`upstream`). Fork features live on
feature branches and arrive through PRs. The fork's earlier work (old `web/` + `server/` layout, area union/merge,
area → perimeter, split line, feet-inches input) is kept unchanged on the branch **`legacy-web`**.

## Detail Views (spatial navigation)

Contract: [`docs/detail-views/CONTRACT.md`](../detail-views/CONTRACT.md).

- **Detail View**: a named rectangle over a drawing detail (or a floor, unit, room, assembly). Its id comes from the
  drawing itself: `detailview-<sheet>-<detail>-<title>-<n>`, e.g. `detailview-A853-3B-kitchen-type-island-2-elevation-1-1`.
- **Detail link**: a detail mark printed on a plan (`3/A853` on one line, or `3B` stacked with `A853`) linked to the view
  of that detail. Status `resolved`, `unresolved` (sheet in the set, view not drawn yet) or `not_in_package`.
- **Summary**: computed from the shapes inside the view plus its child and linked views; each physical id counted once;
  condition multipliers reported, never applied.
- **Detection** reads the PDF text layer only (no OCR, no Plan Indexer). `prewarm_words` opens each PDF once per pass.

| Where | What |
|---|---|
| `backend/detail_views.py` | routes `/api/projects/{id}/detail-views` (list, create, patch, delete, summary, suggest, links, autolink, resolve) |
| `backend/detail_views_detect.py` | sheet words, sheet numbers, detail title/number, detail marks |
| `backend/detail_views_tools.py` | assistant + MCP tools: `list_detail_views`, `suggest_detail_view`, `create_detail_view`, `link_detail`, `autolink_details`, `get_detail_view_summary`, `resolve_detail` (stage `setup`) |
| `frontend/src/components/detailViews/`, `frontend/src/hooks/useCanvasRoute.js` | canvas layer, popup, summary card, tree, route `?sheet=&view=&z=&x=&y=` with Back/Forward |

Checked on The Gallery Arlington DD set (156 sheets): `suggest` on A853 reads `3 — KITCHEN TYPE ISLAND 2 - PLAN` and
`3B — KITCHEN TYPE ISLAND 2 - ELEVATION 1`; marks found on A831 `1/A867 2/A867 3/A853`, on A816 `2/A862 1/A851`;
506 marks over the set; one word-cache pass over 155 sheets ≈ 79 s.

## Run the fork from source on Windows (beside the installed app)

```powershell
# once: copy the installed app's workspace to a dev home (the installed app keeps its own)
robocopy "$env:LOCALAPPDATA\OpenTakeoff\workspace" "$env:USERPROFILE\OpenTakeoff-dev\workspace" /E
cd frontend; npm ci; npm run build; cd ..
pwsh scripts/dev-fork.ps1            # http://127.0.0.1:8765 — open the printed one-use URL once
```

It uses the Python and Node the installed app ships, its own secrets, cache and MCP discovery file
(`OpenTakeoff-dev\.opentakeoff\mcp.json`), and `OTP_REQUIRE_SIGN_IN=0`. Then in the app: Settings → Account & AI →
Connect your own AI agent (writes the agent grant into the dev discovery file).

## MCP for this fork

Use the fork's own MCP server (`mcp/`, `npm ci` once): the installed app's bundled server is older and reads a
different discovery format. `.mcp.json` at the repo root registers it as `opentakeoff-dev` for Claude Code.

## Symbol sweep: where the engine changed

The upstream desktop history arrives in large syncs. The sweep engine (`frontend/src/lib/canvasSweep.ts`,
`symbolsweep*.js`, `backend/seed_sweep.py`, `mcp/symbols.js`) first landed in `e68b298c` (2026-12-01, "OpenTakeoff
1.0"); `d2b0d6ff` (2026-12-08, "Michael's model/door/HVAC/sweep work") rewrote `canvasSweep.ts` (+594/−55); `40045ad2`
(2026-12-13) touched it again. The MCP still accepts `engine: "v1"` beside the default `"v2"` (Precise). Next step:
run v1 vs v2 (and the 12-01 code) on the same Arlington seeds and keep the one that counts right.

## Known test notes (Windows)

- Run backend tests with the app's Python plus pytest in a side folder:
  `PYTHONPATH=<dir with pytest> %LOCALAPPDATA%\OpenTakeoff\resources\python\python.exe -m pytest backend/tests/<file>`.
  Some suites fail to collect on Windows (POSIX signals) or need `psycopg`; run the files you touch.
- `test_mcp_api.py::test_rename_project_renames_through_the_apps_own_rename_route` failed intermittently (2 of ~10
  combined runs), never alone or in smaller subsets; not caused by Detail Views as far as checked.
