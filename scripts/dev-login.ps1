<#
Open a fresh one-use login link for the fork's dev server (scripts/dev-fork.ps1), any time, without restarting it.

The link is minted locally with the dev home's handoff key, in the format of backend/local_mode.issue_handoff:
  code = 1.<issued_at>.<nonce 32 hex>.<HMAC-SHA256(key, "otp-local-handoff-v1|<port>|<issued_at>|<nonce>")>
It is valid for 5 minutes and once. The browser cookie it sets stays valid across dev server restarts.

Usage:  pwsh scripts/dev-login.ps1 [-Path /projects/<id>/canvas] [-Port 8765] [-NoOpen]
#>
param(
  [string]$Path = '/',
  [int]$Port = 8765,
  [string]$DevHome = (Join-Path $env:USERPROFILE 'OpenTakeoff-dev'),
  [switch]$NoOpen
)
$ErrorActionPreference = 'Stop'
$secrets = Join-Path $DevHome 'secrets.env'
$line = (Get-Content $secrets) | Where-Object { $_ -match '^OTP_LOCAL_HANDOFF_KEY=' } | Select-Object -First 1
if (-not $line) { throw "No OTP_LOCAL_HANDOFF_KEY in ${secrets}: start the server once with scripts/dev-fork.ps1" }
$key = [Convert]::FromHexString(($line -split '=', 2)[1].Trim())
$issued = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$nonce = -join ((1..16) | ForEach-Object { '{0:x2}' -f [System.Security.Cryptography.RandomNumberGenerator]::GetInt32(256) })
$hmac = [System.Security.Cryptography.HMACSHA256]::new($key)
$mac = ([BitConverter]::ToString($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("otp-local-handoff-v1|$Port|$issued|$nonce")))).Replace('-', '').ToLower()
$url = "http://127.0.0.1:$Port/api/local/session?code=1.$issued.$nonce.$mac&next=$([Uri]::EscapeDataString($Path))"
if ($NoOpen) { $url } else { Start-Process $url; "Opened a login link for $Path (valid 5 minutes, once)." }
