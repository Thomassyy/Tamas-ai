"""Authenticated, read-only local status API for the TAMÁS AI MT5 bridge.

No trading endpoints exist in this service. Bind to loopback and use a
proper authenticated tunnel/reverse proxy for remote access.
"""
from __future__ import annotations

import hmac
import os
from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException

app = FastAPI(title="TAMÁS AI MT5 Bridge", version="0.1.0")
TOKEN = os.getenv("TAMAS_BRIDGE_TOKEN", "")


def require_token(authorization: str | None = Header(default=None)) -> None:
    if len(TOKEN) < 32:
        raise HTTPException(status_code=503, detail="Bridge token is not configured securely")
    expected = f"Bearer {TOKEN}"
    if authorization is None or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


@app.get("/health")
def health() -> dict[str, Any]:
    # Deliberately reveals no broker, account, or terminal details.
    return {"service": "tamas-mt5-bridge", "alive": True}


@app.get("/v1/status", dependencies=[Depends(require_token)])
def status() -> dict[str, Any]:
    try:
        import MetaTrader5 as mt5
    except ImportError:
        raise HTTPException(status_code=503, detail="MetaTrader5 dependency is unavailable")

    terminal_path = os.getenv("MT5_TERMINAL_PATH") or None
    symbol = os.getenv("MT5_SYMBOL", "XAUUSD")
    initialized = mt5.initialize(path=terminal_path) if terminal_path else mt5.initialize()
    if not initialized:
        return {
            "ok": False,
            "stage": "terminal_initialize",
            "error": str(mt5.last_error()),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "trading_enabled": False,
        }

    try:
        terminal = mt5.terminal_info()
        account = mt5.account_info()
        if terminal is None or account is None:
            return {
                "ok": False,
                "stage": "account_info",
                "error": str(mt5.last_error()),
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "trading_enabled": False,
            }

        symbol_info = mt5.symbol_info(symbol)
        visible = bool(symbol_info and symbol_info.visible)
        if symbol_info is not None and not visible:
            visible = bool(mt5.symbol_select(symbol, True))

        return {
            "ok": bool(terminal.connected and account.server and symbol_info is not None),
            "stage": "read_only_status",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "terminal_connected": bool(terminal.connected),
            "terminal_trade_allowed": bool(terminal.trade_allowed),
            "account_server": str(account.server),
            "account_trade_allowed": bool(account.trade_allowed),
            "account_is_demo": bool(account.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO),
            "requested_symbol": symbol,
            "symbol_found": symbol_info is not None,
            "symbol_visible": visible,
            "trading_enabled": False,
            "orders_submitted": 0,
        }
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    import uvicorn

    # Loopback only. Do not expose this port directly to the public internet.
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.getenv("BRIDGE_PORT", "8765")),
        log_level="info",
    )
