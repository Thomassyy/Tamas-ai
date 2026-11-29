# TAMÁS AI – Vantage MT5 Bridge (Windows VPS)

This folder is the first, **read-only connectivity stage** of the MT5 bridge.

## Current safety state

- It connects to a locally installed MetaTrader 5 terminal and checks terminal/account readiness.
- It does **not** submit, modify, or close orders.
- It does not contain broker credentials.
- Live trading remains disabled until a separately reviewed execution layer, server authentication, risk checks, audit logging, and an explicit operator enable switch are implemented and tested.

## Requirements

1. A Windows VPS with the Vantage MetaTrader 5 desktop terminal installed.
2. Sign in to the intended Vantage MT5 account inside the terminal.
3. Python 3.10 or later (64-bit).
4. From PowerShell, in this folder:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
py -m pip install -r requirements.txt
py agent.py
```

The MetaTrader5 Python package communicates with the locally installed MT5 terminal. Keep the terminal open while the bridge runs.

## Optional environment variables

- `MT5_TERMINAL_PATH`: full path to terminal64.exe, if auto-detection does not find it.
- `MT5_SYMBOL`: symbol to inspect; defaults to `XAUUSD`. Broker suffixes may differ (for example, XAUUSD.a).

Do not put passwords, API keys, or account credentials in source files or GitHub. Log in through the MT5 terminal itself.

## Expected output

A JSON status record with terminal connectivity, account trade permission, and whether the requested symbol is available. The account login number is deliberately not printed.

## Not production-ready

This is not yet connected to the TAMÁS AI server and cannot trade. The next stages are authenticated heartbeat transport, server-side command signing, strict duplicate-command protection, broker-side stop-loss verification, immutable risk limits, kill switch, and comprehensive tests. Never enable unattended live execution based only on a successful connection check.
