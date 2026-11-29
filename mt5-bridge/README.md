# TAMÁS AI – Vantage MT5 Bridge (Windows VPS)

This is an **authenticated, read-only connectivity stage**. It does not submit, modify, or close orders.

## Safety state

- Local status API is bound to `127.0.0.1` only.
- `GET /health` reveals only that the service is alive.
- `GET /v1/status` requires a bearer token of at least 32 characters.
- There are no order-execution endpoints. Trading is hard-coded off.
- Never expose port 8765 directly to the public internet. Remote access must use a properly secured private tunnel or authenticated reverse proxy.

## Requirements

1. Windows VPS with the Vantage MetaTrader 5 desktop terminal installed and signed in.
2. Python 3.10+ (64-bit).
3. In PowerShell, from this folder:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
py -m pip install -r requirements.txt
$env:TAMAS_BRIDGE_TOKEN = -join ((1..48 | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }))
py bridge_api.py
```

Keep the MT5 terminal open. The token is created locally for this PowerShell session; do not send it in chat or commit it to GitHub. Generate and store a persistent secret securely for a production service.

## Local checks

```powershell
Invoke-RestMethod http://127.0.0.1:8765/health
$headers = @{ Authorization = "Bearer $env:TAMAS_BRIDGE_TOKEN" }
Invoke-RestMethod http://127.0.0.1:8765/v1/status -Headers $headers
```

Set `MT5_TERMINAL_PATH` to the full path of `terminal64.exe` if auto-detection fails. Set `MT5_SYMBOL` if Vantage uses a suffix such as `XAUUSD.a`.

## Not production-ready

This service is not yet connected to the TAMÁS AI server and cannot trade. Before any live execution, a separate reviewed layer is required for signed commands, replay/idempotency protection, mandatory stop-loss checks, server-side risk enforcement, audit logs, kill switch, heartbeat monitoring, and failure testing. A successful status response is not permission to trade.
