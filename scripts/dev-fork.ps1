<#
Run this fork of OpenTakeoff from source on Windows, beside (not instead of) the installed desktop app.

- Uses the Python and Node the installed app already ships (same packages as desktop/requirements.lock on Windows).
- Uses its own home (default C:\Users\<you>\OpenTakeoff-dev): workspace COPY, cache, secrets, MCP discovery file.
  The installed app's workspace and ~/.opentakeoff/mcp.json are never touched.
- Prints a one-use login URL; open it once in a normal browser.

Usage:  pwsh scripts/dev-fork.ps1 [-Port 8765] [-DevHome C:\Users\me\OpenTakeoff-dev] [-Build]
MCP:    point an MCP client at this server with env OPENTAKEOFF_HOME=<DevHome>\.opentakeoff
#>
param(
  [int]$Port = 8765,
  [string]$DevHome = (Join-Path $env:USERPROFILE 'OpenTakeoff-dev'),
  [switch]$Build
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$appRes = Join-Path $env:LOCALAPPDATA 'OpenTakeoff\resources'
$python = Join-Path $appRes 'python\python.exe'
$node = Join-Path $appRes 'node\node.exe'
if (-not (Test-Path $python)) { throw "Installed OpenTakeoff Python not found at $python" }

$workspace = Join-Path $DevHome 'workspace'
if (-not (Test-Path $workspace)) {
  throw "No dev workspace at $workspace. Copy one first (the installed app's is %LOCALAPPDATA%\OpenTakeoff\workspace)."
}
New-Item -ItemType Directory -Force (Join-Path $DevHome 'Cache'), (Join-Path $DevHome '.opentakeoff') | Out-Null

# Per-dev-home secrets, created once (never the installed app's keychain values).
$secrets = Join-Path $DevHome 'secrets.env'
$hex = { -join ((1..32) | ForEach-Object { '{0:x2}' -f [System.Security.Cryptography.RandomNumberGenerator]::GetInt32(256) }) }
if (-not (Test-Path $secrets)) {
  @("SPLINE_SESSION_SECRET=$(& $hex)", "OTP_SECRET_KEY=$(& $hex)") | Set-Content -Encoding ascii $secrets
}
# Dev only: a fixed local token and handoff key, so the browser cookie survives a server restart and
# scripts/dev-login.ps1 can mint a fresh one-use login link at any time (local_mode.issue_handoff's format).
$have = (Get-Content $secrets) -join "`n"
if ($have -notmatch '(?m)^OTP_LOCAL_HANDOFF_KEY=') { Add-Content -Encoding ascii $secrets "OTP_LOCAL_HANDOFF_KEY=$(& $hex)" }
if ($have -notmatch '(?m)^OTP_LOCAL_TOKEN=') { Add-Content -Encoding ascii $secrets "OTP_LOCAL_TOKEN=$(& $hex)" }
Get-Content $secrets | ForEach-Object { $k, $v = $_ -split '=', 2; Set-Item "env:$k" $v }

if ($Build) {
  Push-Location (Join-Path $repo 'frontend'); npm run build; Pop-Location
}

$env:OTP_LOCAL = '1'
$env:SPLINE_WORKSPACE = $workspace
$env:OTP_CACHE_DIR = Join-Path $DevHome 'Cache'
$env:OPENTAKEOFF_HOME = Join-Path $DevHome '.opentakeoff'
$env:OTP_NODE = $node
# A developer checkout: no Kentucky AI sign-in screen (ka_account.py). Paid tools stay unavailable without an account.
if (-not $env:OTP_REQUIRE_SIGN_IN) { $env:OTP_REQUIRE_SIGN_IN = '0' }
Push-Location (Join-Path $repo 'backend')
try { & $python -u local_server.py --port $Port } finally { Pop-Location }
