import os
from datetime import datetime, timezone
from typing import Any
import MetaTrader5 as mt5
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware

TOKEN = os.environ.get("MT5_BRIDGE_TOKEN", "").strip()
LOGIN = os.environ.get("MT5_LOGIN", "").strip()
PASSWORD = os.environ.get("MT5_PASSWORD", "").strip()
SERVER = os.environ.get("MT5_SERVER", "").strip()
TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH", "").strip()
app = FastAPI(title="TAMAS AI - MT5 Read-only Bridge", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["Authorization"])

def authorize(authorization: str | None) -> None:
    if not TOKEN: raise HTTPException(status_code=503, detail="Bridge token is not configured")
    if authorization != f"Bearer {TOKEN}": raise HTTPException(status_code=401, detail="Unauthorized")

def connect() -> None:
    kwargs: dict[str, Any] = {}
    if TERMINAL_PATH: kwargs["path"] = TERMINAL_PATH
    if LOGIN: kwargs["login"] = int(LOGIN)
    if PASSWORD: kwargs["password"] = PASSWORD
    if SERVER: kwargs["server"] = SERVER
    if not mt5.initialize(**kwargs):
        code, message = mt5.last_error()
        raise HTTPException(status_code=503, detail=f"MT5 initialize failed: {code} {message}")

def serial(value: Any) -> Any:
    if hasattr(value, "_asdict"): return {k: serial(v) for k, v in value._asdict().items()}
    if isinstance(value, (tuple, list)): return [serial(v) for v in value]
    if isinstance(value, datetime): return value.isoformat()
    return value

@app.get("/health")
def health(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        info = mt5.terminal_info()
        return {"ok": bool(info and info.connected), "terminal_connected": bool(info and info.connected),
                "terminal": serial(info), "version": serial(mt5.version()),
                "checked_at": datetime.now(timezone.utc).isoformat(), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/account")
def account(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        info = mt5.account_info()
        if info is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"account_info failed: {code} {message}")
        return {"account": serial(info), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/positions")
def positions(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        items = mt5.positions_get()
        if items is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"positions_get failed: {code} {message}")
        return {"positions": serial(items), "count": len(items), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/tick/{symbol}")
def tick(symbol: str, authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        item = mt5.symbol_info_tick(symbol)
        if item is None: raise HTTPException(status_code=404, detail=f"No tick for symbol: {symbol}")
        return {"symbol": symbol, "tick": serial(item), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/")
def root():
    return {"service": "TAMAS AI MT5 Bridge", "mode": "READ_ONLY", "message": "Authenticated read-only bridge"}
