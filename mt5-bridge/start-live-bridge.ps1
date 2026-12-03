# TAMAS AI - explicit guarded LIVE bridge launcher
# This sets the two LIVE opt-in flags for this Bridge process only.
# It does not bypass MT5 connection, REAL-account, token, or risk checks.

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$env:MT5_LIVE_EXECUTION_ENABLED = "true"
$env:MT5_LIVE_EXECUTION_CONFIRMATION = "I_ACCEPT_LIVE_TRADING_RISK"

if ([string]::IsNullOrWhiteSpace($env:MT5_BRIDGE_TOKEN)) {
    throw "MT5_BRIDGE_TOKEN is missing. Configure the existing Bridge token in Windows before starting."
}

Write-Host "LIVE opt-in flags loaded for this Bridge process."
Write-Host "Starting guarded MT5 Bridge on 127.0.0.1:8787 ..."
python -m uvicorn bridge:app --host 127.0.0.1 --port 8787
