# TAMAS AI - MetaTrader 5 Bridge (read-only)

Windows bridge for the locally running MT5 terminal. This first version is READ-ONLY:
account information, open positions and quotes only. It cannot place, modify or close trades.

Requirements: Windows 10/11, 64-bit Python 3.11 or 3.12, MT5 desktop installed and signed in.

Start PowerShell in this folder and run .\start-bridge.ps1. Set a long random MT5_BRIDGE_TOKEN when prompted. The service listens only on 127.0.0.1:8787.

Authenticated endpoints:
- GET /health
- GET /account
- GET /positions
- GET /tick/XAUUSD (use your broker's exact symbol)

Every data endpoint requires Authorization: Bearer <MT5_BRIDGE_TOKEN>.

Do not expose port 8787 directly to the internet. Use a secured HTTPS tunnel restricted to your own account, then configure the HTTPS URL and same token in Render secrets. Never share MT5 passwords or bridge tokens in chat.

The existing TAMAS AI server contains order-execution scaffolding, but this bridge intentionally has no /orders/open or /orders/close routes. Keep live trading disabled until a separately reviewed and tested order bridge is implemented.
