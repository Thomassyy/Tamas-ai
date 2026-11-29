"""TAMÁS AI MT5 bridge – read-only connectivity probe.

This module intentionally does not place or modify trades.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False, default=str))


def main() -> int:
    try:
        import MetaTrader5 as mt5
    except ImportError:
        emit({
            "ok": False,
            "stage": "dependency",
            "error": "MetaTrader5 package is not installed. Run: py -m pip install -r requirements.txt",
        })
        return 2

    terminal_path = os.getenv("MT5_TERMINAL_PATH") or None
    symbol = os.getenv("MT5_SYMBOL", "XAUUSD")

    initialized = mt5.initialize(path=terminal_path) if terminal_path else mt5.initialize()
    if not initialized:
        emit({
            "ok": False,
            "stage": "terminal_initialize",
            "error": str(mt5.last_error()),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })
        return 3

    try:
        terminal = mt5.terminal_info()
        account = mt5.account_info()
        if terminal is None or account is None:
            emit({
                "ok": False,
                "stage": "account_info",
                "error": str(mt5.last_error()),
                "timestamp": datetime.now(timezone.utc).isoformat(),
            })
            return 4

        symbol_info = mt5.symbol_info(symbol)
        symbol_visible = bool(symbol_info and symbol_info.visible)
        if symbol_info and not symbol_visible:
            symbol_visible = bool(mt5.symbol_select(symbol, True))

        status = {
            "ok": bool(terminal.connected and account.server),
            "stage": "read_only_check",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "terminal_connected": bool(terminal.connected),
            "terminal_trade_allowed": bool(terminal.trade_allowed),
            "account_server": str(account.server),
            "account_trade_allowed": bool(account.trade_allowed),
            "account_is_demo": bool(account.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO),
            "requested_symbol": symbol,
            "symbol_found": symbol_info is not None,
            "symbol_visible": symbol_visible,
            "trading_enabled": False,
            "orders_submitted": 0,
        }
        emit(status)
        return 0 if status["ok"] and status["symbol_found"] else 5
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    sys.exit(main())
