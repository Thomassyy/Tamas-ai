$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path ".venv")) { py -3 -m venv .venv }
& ".\.venv\Scripts\python.exe" -m pip install --upgrade pip
& ".\.venv\Scripts\python.exe" -m pip install -r requirements.txt
if (-not $env:MT5_BRIDGE_TOKEN) { $env:MT5_BRIDGE_TOKEN = Read-Host "Adj meg egy hosszú, véletlenszerű Bridge tokent" }
if (-not $env:MT5_TERMINAL_PATH) {
  $defaultPath = "$env:APPDATA\MetaQuotes\Terminal\terminal64.exe"
  if (Test-Path $defaultPath) { $env:MT5_TERMINAL_PATH = $defaultPath }
}
Write-Host "TAMAS AI MT5 Bridge indul: csak olvasási mód."
Write-Host "Hagyd nyitva a MetaTrader 5-öt és jelentkezz be a Vantage számládra."
& ".\.venv\Scripts\python.exe" -m uvicorn bridge:app --host 127.0.0.1 --port 8787
