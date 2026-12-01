import os
from datetime import datetime, timezone
from typing import Any
import MetaTrader5 as mt5
from fastapi import FastAPI, Header, HTTPException, Body
from fastapi.middleware.cors import CORSMiddleware

TOKEN = os.environ.get("MT5_BRIDGE_TOKEN", "").strip()
LOGIN = os.environ.get("MT5_LOGIN", "").strip()
PASSWORD = os.environ.get("MT5_PASSWORD", "").strip()
SERVER = os.environ.get("MT5_SERVER", "").strip()
TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH", "").strip()
app = FastAPI(title="TAMAS AI - MT5 Read-only Bridge", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])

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



@app.post("/calculate-risk")
def calculate_risk(payload: dict[str, Any] = Body(...), authorization: str | None = Header(default=None)):
    """Read-only calculation of the proposed XAUUSD loss at the supplied stop loss."""
    authorize(authorization); connect()
    try:
        symbol = str(payload.get("symbol", "")).upper()
        direction = str(payload.get("direction", "")).upper()
        volume = float(payload.get("volume", 0))
        entry = float(payload.get("entryPrice", 0))
        stop = float(payload.get("stopLoss", 0))
        if symbol != "XAUUSD" or direction not in ("BUY", "SELL"):
            raise HTTPException(status_code=400, detail="Only XAUUSD BUY/SELL risk calculations are supported")
        if not all(map(lambda x: x > 0 and x < float("inf"), (volume, entry, stop))):
            raise HTTPException(status_code=400, detail="Volume, entry and stop loss must be positive finite numbers")
        if (direction == "BUY" and stop >= entry) or (direction == "SELL" and stop <= entry):
            raise HTTPException(status_code=400, detail="Stop loss is on the wrong side of entry")
        spec = mt5.symbol_info(symbol)
        account = mt5.account_info()
        if spec is None or account is None or float(account.balance) <= 0:
            raise HTTPException(status_code=503, detail="Symbol specification or account balance unavailable")
        if volume < float(spec.volume_min) or volume > float(spec.volume_max):
            raise HTTPException(status_code=400, detail="Volume is outside broker limits")
        step = float(spec.volume_step)
        if step <= 0 or abs(round(volume / step) * step - volume) > 1e-8:
            raise HTTPException(status_code=400, detail="Volume does not match broker volume step")
        order_type = mt5.ORDER_TYPE_BUY if direction == "BUY" else mt5.ORDER_TYPE_SELL
        pnl_at_sl = mt5.order_calc_profit(order_type, symbol, volume, entry, stop)
        if pnl_at_sl is None or not float(pnl_at_sl) < 0:
            raise HTTPException(status_code=503, detail="MT5 could not calculate a valid stop-loss loss")
        loss_amount = abs(float(pnl_at_sl))
        return {
            "mode": "READ_ONLY", "source": "MT5_ORDER_CALC_PROFIT",
            "symbol": symbol, "direction": direction, "volume": volume,
            "entryPrice": entry, "stopLoss": stop, "accountBalance": float(account.balance),
            "accountCurrency": str(account.currency), "riskAmount": loss_amount,
            "riskPercent": loss_amount / float(account.balance) * 100.0,
        }
    finally:
        mt5.shutdown()

@app.get("/risk-state")
def risk_state(authorization: str | None = Header(default=None)):
    """Authoritative, read-only risk snapshot from the connected MT5 account."""
    authorize(authorization); connect()
    try:
        account = mt5.account_info()
        positions = mt5.positions_get()
        if account is None or positions is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 risk data unavailable: {code} {message}")

        now = datetime.now().astimezone()
        day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        deals = mt5.history_deals_get(day_start, now)
        if deals is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 daily history unavailable: {code} {message}")

        # Include realized deal components; fail closed if MT5 cannot provide history.
        daily_net = sum(
            float(getattr(d, "profit", 0.0) or 0.0)
            + float(getattr(d, "commission", 0.0) or 0.0)
            + float(getattr(d, "swap", 0.0) or 0.0)
            + float(getattr(d, "fee", 0.0) or 0.0)
            for d in deals
        )
        balance = float(account.balance)
        if balance <= 0:
            raise HTTPException(status_code=503, detail="Invalid account balance; risk snapshot unavailable")

        position_rows = []
        total_open_risk = 0.0
        risk_complete = True
        for position in positions:
            symbol = str(position.symbol)
            volume = float(position.volume)
            entry = float(position.price_open)
            stop = float(position.sl or 0.0)
            if stop <= 0:
                risk_complete = False
                risk_amount = None
            else:
                order_type = mt5.ORDER_TYPE_BUY if position.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
                risk_amount = mt5.order_calc_profit(order_type, symbol, volume, entry, stop)
                if risk_amount is None:
                    risk_complete = False
                else:
                    risk_amount = max(0.0, -float(risk_amount))
                    total_open_risk += risk_amount
            position_rows.append({
                "ticket": int(position.ticket), "symbol": symbol, "type": int(position.type),
                "volume": volume, "entry": entry, "stopLoss": stop,
                "riskAmount": risk_amount,
                "riskPercent": (risk_amount / balance * 100.0) if risk_amount is not None else None,
            })

        daily_loss_amount = max(0.0, -daily_net)
        return {
            "mode": "READ_ONLY",
            "source": "MT5_ACCOUNT_AND_HISTORY",
            "accountCurrency": str(account.currency),
            "balance": balance,
            "equity": float(account.equity),
            "dailyNetPnl": daily_net,
            "dailyLossPercent": daily_loss_amount / balance * 100.0,
            "openRiskAmount": total_open_risk if risk_complete else None,
            "openRiskPercent": total_open_risk / balance * 100.0 if risk_complete else None,
            "riskComplete": risk_complete,
            "positions": position_rows,
            "positionCount": len(position_rows),
            "checkedAt": datetime.now(timezone.utc).isoformat(),
        }
    finally:
        mt5.shutdown()


@app.get("/candles/{symbol}/M1")
def candles_m1(symbol: str, count: int = 120, authorization: str | None = Header(default=None)):
    """Read-only M1 candles. Position 1 skips the still-forming candle."""
    authorize(authorization)
    if not 2 <= count <= 500:
        raise HTTPException(status_code=400, detail="A gyertyák száma 2 és 500 közötti egész szám lehet.")
    symbol = symbol.upper()
    if symbol != "XAUUSD":
        raise HTTPException(status_code=400, detail="Only XAUUSD M1 candles are supported.")
    connect()
    try:
        if not mt5.symbol_select(symbol, True):
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 symbol_select failed: {code} {message}")
        rates = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M1, 1, count)
        if rates is None or len(rates) == 0:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 M1 candles unavailable: {code} {message}")
        rows = []
        for rate in rates:
            rows.append({
                "time": int(rate["time"]),
                "timeIso": datetime.fromtimestamp(int(rate["time"]), timezone.utc).isoformat(),
                "open": float(rate["open"]),
                "high": float(rate["high"]),
                "low": float(rate["low"]),
                "close": float(rate["close"]),
                "tickVolume": int(rate["tick_volume"]),
                "spread": int(rate["spread"]),
                "realVolume": int(rate["real_volume"]),
            })
        return {"symbol": symbol, "timeframe": "M1", "count": len(rows),
                "candles": rows, "closedCandlesOnly": True, "mode": "READ_ONLY"}
    finally:
        mt5.shutdown()

@app.get("/")
def root():
    return {"service": "TAMAS AI MT5 Bridge", "mode": "READ_ONLY", "message": "Authenticated read-only bridge"}
